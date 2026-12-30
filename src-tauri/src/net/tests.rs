//! Two (and three) devices on this machine: pairing, access rules and refusals.

use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use super::config::Peer;
use super::identity::to_hex;
use super::service::{Answer, NetService, PROMPT_EVENT};
use crate::util::Locked;

struct Device {
    service: NetService,
    _dir: tempfile::TempDir,
    prompts: Arc<Mutex<Vec<Value>>>,
    events: Arc<Mutex<Vec<(String, Value)>>>,
    /// From now on its user says no.
    decline: Arc<Mutex<bool>>,
}

/// A device whose user answers every question with `answer`.
fn device(answer: Answer) -> Device {
    let dir = tempfile::tempdir().unwrap();
    let cell: Arc<OnceLock<NetService>> = Arc::new(OnceLock::new());
    let prompts = Arc::new(Mutex::new(Vec::new()));
    let events = Arc::new(Mutex::new(Vec::new()));
    let decline = Arc::new(Mutex::new(false));
    let (c, p, e, d) = (cell.clone(), prompts.clone(), events.clone(), decline.clone());
    let emit = Arc::new(move |event: &str, payload: Value| {
        e.locked().push((event.to_string(), payload.clone()));
        if event == PROMPT_EVENT && payload.get("done").is_none() {
            p.locked().push(payload.clone());
            let id = payload["id"].as_u64().unwrap();
            let c = c.clone();
            let answer = if *d.locked() { Answer { accept: false, ..answer } } else { answer };
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(50));
                c.get().unwrap().answer(id, answer);
            });
        }
    });
    let service = NetService::new(dir.path().join("net"), &[], emit).unwrap();
    let _ = cell.set(service.clone());
    service.set_folders(dir.path().join("Downloads"), dir.path().join("Pictures"));
    Device { service, _dir: dir, prompts, events, decline }
}

fn wait_until(what: &str, f: impl Fn() -> bool) {
    for _ in 0..100 {
        if f() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("timed out waiting for {what}");
}

fn connected(d: &Device, id: &str) -> bool {
    d.service.status().peers.iter().any(|p| p.id == id && p.connected)
}

const YES_ALL: Answer = Answer { accept: true, allow_read: true, allow_write: true };

#[test]
fn pairing_access_and_refusals() {
    tauri::async_runtime::block_on(async {
        let desktop = device(YES_ALL);
        let phone = device(YES_ALL);
        let shared = tempfile::tempdir().unwrap();
        std::fs::write(shared.path().join("note.txt"), b"hi").unwrap();

        // Off by default: no invitation, no pairing.
        assert!(desktop.service.create_invite().is_err());
        desktop.service.set_enabled(true).await.unwrap();
        phone.service.set_enabled(true).await.unwrap();
        desktop.service.add_share("Work", shared.path().to_str().unwrap()).unwrap();

        // The phone pairs with the desktop's invitation and gives the desktop no access.
        let invite = desktop.service.create_invite().unwrap();
        let desktop_id = phone.service.pair(&invite.code, false, false).await.unwrap();
        let phone_id = phone.service.device_id();
        assert_eq!(desktop_id, desktop.service.device_id());
        wait_until("both connected", || connected(&desktop, &phone_id) && connected(&phone, &desktop_id));
        assert_eq!(desktop.prompts.locked()[0]["kind"], "pair");
        wait_until("access message", || phone.service.status().peers[0].remote.write);

        // The desktop's user gave the phone read and write access.
        let list = phone.service.call(&desktop_id, "fs.list", json!({ "share": "Work", "path": "" })).await.unwrap();
        assert_eq!(list[0]["name"], "note.txt");
        phone
            .service
            .call(&desktop_id, "fs.write", json!({ "share": "Work", "path": "new.txt", "data": "aGVsbG8=" }))
            .await
            .unwrap();
        assert_eq!(std::fs::read(shared.path().join("new.txt")).unwrap(), b"hello");
        assert!(phone.service.call(&desktop_id, "fs.read", json!({ "share": "Work", "path": "../x" })).await.is_err());
        assert!(phone.service.call(&desktop_id, "terminal.run", json!({})).await.is_err(), "no other methods");

        // The phone gave the desktop nothing.
        assert!(desktop.service.call(&phone_id, "fs.shares", json!({})).await.is_err());

        // Taking write access away applies to the next request.
        desktop.service.set_peer_access(&phone_id, true, false).unwrap();
        assert!(phone
            .service
            .call(&desktop_id, "fs.write", json!({ "share": "Work", "path": "new.txt", "data": "eA==" }))
            .await
            .is_err());

        // An invitation works once.
        assert!(phone.service.pair(&invite.code, false, false).await.is_err());

        // A device that was never paired is dropped even when it knows the desktop's key.
        let stranger = device(YES_ALL);
        stranger.service.set_enabled(true).await.unwrap();
        let port = desktop.service.status().port.unwrap();
        stranger
            .service
            .remember(Peer {
                id: desktop_id.clone(),
                name: "desktop".into(),
                public_key: to_hex(&from_status_key(&phone, &desktop_id)),
                platform: String::new(),
                addresses: vec![format!("127.0.0.1:{port}")],
                allow_read: false,
                allow_write: false,
                clipboard: false,
                allow_backup: false,
                paired_at: 0,
            })
            .unwrap();
        assert!(stranger.service.connect(&desktop_id).await.is_err());
        assert!(!connected(&desktop, &stranger.service.device_id()));

        // CreaCore's own folder cannot be shared.
        assert!(desktop.service.add_share("Keys", desktop._dir.path().join("net").to_str().unwrap()).is_err());

        // Turning off closes everything, and nothing connects while off.
        desktop.service.set_enabled(false).await.unwrap();
        wait_until("phone sees the disconnect", || !connected(&phone, &desktop_id));
        assert!(phone.service.connect(&desktop_id).await.is_err());
        assert!(!connected(&desktop, &phone_id));
    });
}

#[test]
fn settings_that_cannot_be_saved_give_no_new_rights() {
    tauri::async_runtime::block_on(async {
        let d = device(YES_ALL);
        let peer: Peer = serde_json::from_value(json!({ "id": "a", "name": "Phone", "publicKey": "", "allowRead": true, "allowWrite": false, "pairedAt": 0 })).unwrap();
        d.service.remember(peer).unwrap();
        d.service.set_device_name("Desk").unwrap();
        // Nothing can be written over a folder.
        let file = d._dir.path().join("net").join("sync.json");
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir_all(file.join("x")).unwrap();

        assert!(d.service.set_device_name("Other").is_err());
        assert_eq!(d.service.status().device_name, "Desk");
        assert!(d.service.set_peer_access("a", true, true).is_err());
        let rights = || d.service.status().peers.first().map(|p| (p.allow_read, p.allow_write));
        assert_eq!(rights(), Some((true, false)));
        // What is taken away is gone at once.
        assert!(d.service.set_peer_access("a", false, false).is_err());
        assert_eq!(rights(), Some((false, false)));
        assert!(d.service.forget_peer("a").is_err());
        assert_eq!(rights(), None);
    });
}

#[test]
fn sending_files_and_the_clipboard() {
    tauri::async_runtime::block_on(async {
        let desktop = device(YES_ALL);
        let phone = device(YES_ALL);
        desktop.service.set_enabled(true).await.unwrap();
        phone.service.set_enabled(true).await.unwrap();
        let invite = desktop.service.create_invite().unwrap();
        let desktop_id = phone.service.pair(&invite.code, false, false).await.unwrap();
        let phone_id = phone.service.device_id();
        wait_until("both connected", || connected(&desktop, &phone_id) && connected(&phone, &desktop_id));

        let here = tempfile::tempdir().unwrap();
        let big: Vec<u8> = (0..2_500_000u32).map(|i| i as u8).collect();
        let paths = vec![here.path().join("big.bin"), here.path().join("empty.txt")];
        std::fs::write(&paths[0], &big).unwrap();
        std::fs::write(&paths[1], b"").unwrap();
        let sent = phone.service.send_files(&desktop_id, &paths, false, 1).await.unwrap();
        assert!(sent.accepted && sent.sent == 2 && sent.failed.is_empty(), "{sent:?}");
        let downloads = desktop._dir.path().join("Downloads");
        assert_eq!(std::fs::read(downloads.join("big.bin")).unwrap(), big);
        assert!(downloads.join("empty.txt").is_file());
        assert_eq!(desktop.prompts.locked().iter().filter(|p| p["kind"] == "send").count(), 1);
        wait_until("the news", || desktop.events.locked().iter().any(|(e, p)| e == "net://received" && p["paths"].as_array().unwrap().len() == 2));

        // A backup asks once, then only sends what is new.
        let first = phone.service.send_files(&desktop_id, &paths, true, 2).await.unwrap();
        assert_eq!((first.sent, first.already), (2, 0));
        let again = phone.service.send_files(&desktop_id, &paths, true, 3).await.unwrap();
        assert_eq!((again.sent, again.already), (0, 2));
        assert_eq!(desktop.prompts.locked().iter().filter(|p| p["kind"] == "backup").count(), 1);

        // Nothing without an accepted offer, and folders are not files.
        assert!(phone.service.call(&desktop_id, "send.data", json!({ "id": 1, "file": 0, "data": "eA==", "last": true })).await.is_err());
        assert!(phone.service.send_files(&desktop_id, &[here.path().to_path_buf()], false, 4).await.is_err());

        // The clipboard: both sides have to turn it on.
        let got = |d: &Device| d.events.locked().iter().filter(|(e, _)| e == "net://clipboard").count();
        phone.service.set_peer_options(&desktop_id, true, false).unwrap();
        assert!(phone.service.call(&desktop_id, "clipboard.set", json!({ "text": "x" })).await.is_err());
        assert_eq!(got(&desktop), 0);
        desktop.service.set_peer_options(&phone_id, true, false).unwrap();
        phone.service.send_clipboard("hello".into()).await;
        wait_until("the text", || got(&desktop) == 1);

        // CreaCore's own folder is no place for received files.
        assert!(desktop.service.set_receive_folder(Some(desktop._dir.path().join("net").to_string_lossy().into())).is_err());
    });
}

#[test]
fn a_declined_offer_sends_nothing() {
    tauri::async_runtime::block_on(async {
        let desktop = device(YES_ALL);
        let phone = device(YES_ALL);
        desktop.service.set_enabled(true).await.unwrap();
        phone.service.set_enabled(true).await.unwrap();
        let invite = desktop.service.create_invite().unwrap();
        let desktop_id = phone.service.pair(&invite.code, false, false).await.unwrap();
        let phone_id = phone.service.device_id();
        wait_until("both connected", || connected(&desktop, &phone_id) && connected(&phone, &desktop_id));
        *desktop.decline.locked() = true;
        let here = tempfile::tempdir().unwrap();
        let file = here.path().join("a.txt");
        std::fs::write(&file, b"x").unwrap();
        let result = phone.service.send_files(&desktop_id, std::slice::from_ref(&file), false, 1).await.unwrap();
        assert!(!result.accepted);
        assert!(!desktop._dir.path().join("Downloads").exists());
        // Asking again at once is refused without a question.
        assert!(phone.service.send_files(&desktop_id, &[file], false, 2).await.is_err());
        assert_eq!(desktop.prompts.locked().iter().filter(|p| p["kind"] == "send").count(), 1);
    });
}

/// The desktop's public key as the phone stored it.
fn from_status_key(d: &Device, id: &str) -> [u8; 32] {
    d.service.peer_key(id).unwrap()
}

/// A device for trying the web version against by hand: sync on, a shared
/// folder with one file, every question answered yes. Writes a pairing code to
/// the file named by `CREACORE_WEB_TEST_INVITE` and runs until stopped:
/// `cargo test web_test_server -- --ignored --nocapture`.
#[test]
#[ignore = "a server for the test of the web version, which runs until it is stopped"]
fn web_test_server() {
    tauri::async_runtime::block_on(async {
        let desktop = device(YES_ALL);
        desktop.service.set_enabled(true).await.unwrap();
        let shared = desktop._dir.path().join("shared");
        std::fs::create_dir_all(shared.join("notes")).unwrap();
        std::fs::write(shared.join("hello.txt"), "Hello from the desktop").unwrap();
        desktop.service.add_share("Shared", shared.to_str().unwrap()).unwrap();
        let status = desktop.service.status();
        println!("listening on port {:?}, web: {}", status.port, status.web);
        let mut last = String::new();
        loop {
            if desktop.service.status().invite_expires_at.is_none() {
                let invite = desktop.service.create_invite().unwrap();
                if let Ok(file) = std::env::var("CREACORE_WEB_TEST_INVITE") {
                    std::fs::write(file, &invite.code).unwrap();
                }
                println!("invite: {}", invite.code);
            }
            let status = desktop.service.status();
            let connected = status.peers.iter().filter(|p| p.connected).count();
            let files: Vec<_> = std::fs::read_dir(&shared).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name()).collect();
            let now = format!("peers: {} paired, {} connected; files: {files:?}", status.peers.len(), connected);
            if now != last {
                println!("{now}");
                last = now;
            }
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
    });
}

/// Findings 2 and 3 of docs/review: sessions that start and end at the same time.
#[test]
fn turning_sync_off_and_on_while_connecting() {
    let (done, finished) = std::sync::mpsc::channel();
    // Apart, so that a lock that is never given back fails the test instead of keeping it waiting.
    std::thread::spawn(move || {
        tauri::async_runtime::block_on(async {
            let desktop = device(YES_ALL);
            let phone = device(YES_ALL);
            desktop.service.set_enabled(true).await.unwrap();
            phone.service.set_enabled(true).await.unwrap();
            let invite = desktop.service.create_invite().unwrap();
            let desktop_id = phone.service.pair(&invite.code, true, true).await.unwrap();
            let phone_id = phone.service.device_id();
            let mut work = Vec::new();
            for (service, other) in [(desktop.service.clone(), phone_id.clone()), (phone.service.clone(), desktop_id.clone())] {
                let dialing = service.clone();
                work.push(tokio::spawn(async move {
                    for _ in 0..30 {
                        let _ = tokio::time::timeout(Duration::from_secs(2), dialing.connect(&other)).await;
                        dialing.status();
                        tokio::time::sleep(Duration::from_millis(5)).await;
                    }
                }));
                work.push(tokio::spawn(async move {
                    for round in 0..15u64 {
                        service.set_enabled(false).await.unwrap();
                        assert!(service.status().peers.iter().all(|p| !p.connected), "connected while off");
                        tokio::time::sleep(Duration::from_millis(round * 3)).await;
                        service.set_enabled(true).await.unwrap();
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                }));
            }
            for task in work {
                task.await.unwrap();
            }
            // And afterwards it still works.
            for _ in 0..50 {
                if connected(&desktop, &phone_id) && connected(&phone, &desktop_id) {
                    break;
                }
                let _ = tokio::time::timeout(Duration::from_secs(2), phone.service.connect(&desktop_id)).await;
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            assert!(phone.service.call(&desktop_id, "fs.shares", json!({})).await.is_ok(), "no connection afterwards");
        });
        let _ = done.send(());
    });
    finished.recv_timeout(Duration::from_secs(60)).expect("sync stood still or failed (see above)");
}

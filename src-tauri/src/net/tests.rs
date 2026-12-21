//! Two (and three) devices on this machine: pairing, access rules and refusals.

use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use super::config::Peer;
use super::identity::to_hex;
use super::service::{Answer, NetService, PROMPT_EVENT};

struct Device {
    service: NetService,
    _dir: tempfile::TempDir,
    prompts: Arc<Mutex<Vec<Value>>>,
}

/// A device whose user answers every question with `answer`.
fn device(answer: Answer) -> Device {
    let dir = tempfile::tempdir().unwrap();
    let cell: Arc<OnceLock<NetService>> = Arc::new(OnceLock::new());
    let prompts = Arc::new(Mutex::new(Vec::new()));
    let (c, p) = (cell.clone(), prompts.clone());
    let emit = Arc::new(move |event: &str, payload: Value| {
        if event == PROMPT_EVENT && payload.get("done").is_none() {
            p.lock().unwrap().push(payload.clone());
            let id = payload["id"].as_u64().unwrap();
            let c = c.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(50));
                c.get().unwrap().answer(id, answer);
            });
        }
    });
    let service = NetService::new(dir.path().join("net"), &[], emit).unwrap();
    let _ = cell.set(service.clone());
    Device { service, _dir: dir, prompts }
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
        assert_eq!(desktop.prompts.lock().unwrap()[0]["kind"], "pair");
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

/// The desktop's public key as the phone stored it.
fn from_status_key(d: &Device, id: &str) -> [u8; 32] {
    d.service.peer_key(id).unwrap()
}

/// A device for trying the web version against by hand: sync on, a shared
/// folder with one file, every question answered yes. Writes a pairing code to
/// the file named by `CREACORE_WEB_TEST_INVITE` and runs until stopped:
/// `cargo test web_test_server -- --ignored --nocapture`.
#[test]
#[ignore]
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

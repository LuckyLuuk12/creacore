//! The native side of the AI module (docs/decisions/0074).
//!
//! Keys of AI providers are in the system's credential store. The page can
//! store and remove a key but never read one: requests are sent from here,
//! and a key goes only to the address it was entered for.
//!
//! - `mcp`:    the local server other programs reach the tools of CreaCore through.
//! - `agents`: AI programs with a command line, limited to those tools.
//! - `run`:    commands the person agreed to.

pub mod agents;
pub mod mcp;
pub mod run;

use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::Url;

use crate::error::{AppError, AppResult};
use crate::util::Locked;

const KEYRING_SERVICE: &str = "CreaCore AI";

#[derive(Serialize, Deserialize)]
struct StoredKey {
    key: String,
    /// The only address it is sent to, e.g. `https://api.openai.com`.
    origin: String,
}

/// `https://host:port` of an address, which may only be http(s).
fn origin_of(url: &str) -> AppResult<String> {
    let bad = || AppError::InvalidArgument("only http and https addresses can be used".into());
    let url = Url::parse(url).map_err(|_| bad())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err(bad());
    }
    Ok(url.origin().ascii_serialization())
}

/// Whether nobody can read along on the way: encrypted, or never leaving this computer.
fn is_private(origin: &str) -> bool {
    Url::parse(origin).is_ok_and(|url| url.scheme() == "https" || matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
}

// ---- keys ------------------------------------------------------------------------------

fn entry(name: &str) -> AppResult<keyring::Entry> {
    // Phones have no store here that lasts.
    if cfg!(mobile) {
        return Err(AppError::Command("keys cannot be kept safely on this device".into()));
    }
    keyring::Entry::new(KEYRING_SERVICE, name).map_err(|e| AppError::Command(format!("the credential store is not available: {e}")))
}

fn read_secret(name: &str) -> AppResult<Option<String>> {
    match entry(name)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Command(format!("the credential store does not answer: {e}"))),
    }
}

fn write_secret(name: &str, secret: &str) -> AppResult<()> {
    entry(name)?.set_password(secret).map_err(|e| AppError::Command(format!("could not save the key in the credential store: {e}")))
}

fn checked_id(id: &str) -> AppResult<String> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err(AppError::InvalidArgument("not a connection".into()));
    }
    Ok(format!("connection-{id}"))
}

pub fn set_key(connection: &str, url: &str, key: &str) -> AppResult<()> {
    let name = checked_id(connection)?;
    let origin = origin_of(url)?;
    if !is_private(&origin) {
        return Err(AppError::InvalidArgument("a key is only sent over https, or to this computer".into()));
    }
    let key = key.trim();
    if key.is_empty() || key.len() > 4000 || !key.bytes().all(|b| (0x21..0x7f).contains(&b)) {
        return Err(AppError::InvalidArgument("this does not look like a key".into()));
    }
    write_secret(&name, &serde_json::to_string(&StoredKey { key: key.into(), origin }).map_err(|e| AppError::Internal(e.to_string()))?)
}

pub fn delete_key(connection: &str) -> AppResult<()> {
    match entry(&checked_id(connection)?)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Command(format!("could not remove the key: {e}"))),
    }
}

/// The address a stored key is for; none without a key.
pub fn key_origin(connection: &str) -> AppResult<Option<String>> {
    Ok(stored_key(connection)?.map(|k| k.origin))
}

fn stored_key(connection: &str) -> AppResult<Option<StoredKey>> {
    Ok(read_secret(&checked_id(connection)?)?.and_then(|json| serde_json::from_str(&json).ok()))
}

fn key_for(stored: Option<StoredKey>, url: &str) -> AppResult<Option<String>> {
    let origin = origin_of(url)?;
    match stored {
        Some(k) if k.origin == origin && is_private(&origin) => Ok(Some(k.key)),
        Some(k) => Err(AppError::InvalidArgument(format!("the key of this connection is for {}: enter it again to use it for {origin}", k.origin))),
        None => Ok(None),
    }
}

// ---- requests --------------------------------------------------------------------------

/// How a provider wants the key.
#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    Openai,
    Anthropic,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRequest {
    /// Names it for `cancel`.
    pub id: String,
    pub connection: String,
    pub style: Style,
    pub url: String,
    /// JSON to post; without it this is a GET.
    pub body: Option<String>,
}

/// Running requests and commands, by the id the page gave them.
#[derive(Default)]
pub struct Running(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl Running {
    /// Does `work`, which should stop once the flag it gets is true.
    pub fn during<T>(&self, id: &str, work: impl FnOnce(&AtomicBool) -> T) -> T {
        /// Takes it off the list, also after a panic.
        struct Listed<'a>(&'a Running, &'a str);
        impl Drop for Listed<'_> {
            fn drop(&mut self) {
                self.0 .0.locked().remove(self.1);
            }
        }
        let flag = Arc::new(AtomicBool::new(false));
        self.0.locked().insert(id.to_string(), flag.clone());
        let _listed = Listed(self, id);
        work(&flag)
    }
    pub fn cancel(&self, id: &str) {
        if let Some(flag) = self.0.locked().get(id) {
            flag.store(true, Ordering::Relaxed);
        }
    }
    /// For when the app closes: commands must not go on without it. Waits a moment for them to stop.
    pub fn cancel_all(&self) {
        let ended = std::time::Instant::now();
        loop {
            let all = self.0.locked();
            all.values().for_each(|flag| flag.store(true, Ordering::Relaxed));
            let none = all.is_empty();
            drop(all);
            if none || ended.elapsed() > Duration::from_millis(700) {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

/// Sends a request to a provider and hands over the answer as it comes in. Returns the status.
pub fn send(request: AiRequest, cancel: &AtomicBool, on_text: &Channel<String>) -> AppResult<u16> {
    let key = if cfg!(mobile) { None } else { key_for(stored_key(&request.connection)?, &request.url)? };
    send_with(request, key, cancel, &|text| on_text.send(text).is_ok())
}

/// Runs `work` and, when `cancel` is set, `stop` beside it: a read that waits for a slow model does not look by itself.
fn stoppable<T>(cancel: &AtomicBool, stop: impl FnOnce() + Send, work: impl FnOnce() -> T) -> T {
    let (done, wait) = std::sync::mpsc::channel::<()>();
    std::thread::scope(|scope| {
        scope.spawn(move || {
            // Ends as soon as `done` is gone, also when `work` panics.
            while wait.recv_timeout(Duration::from_millis(100)) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
                if cancel.load(Ordering::Relaxed) {
                    return stop();
                }
            }
        });
        let _done = done;
        work()
    })
}

fn send_with(request: AiRequest, key: Option<String>, cancel: &AtomicBool, on_text: &dyn Fn(String) -> bool) -> AppResult<u16> {
    origin_of(&request.url)?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        // A model on a slow computer can take minutes before its first word.
        .timeout_recv_response(Some(Duration::from_secs(900)))
        .timeout_per_read(Some(Duration::from_secs(900)))
        .http_status_as_error(false)
        // The key goes to the address the person gave, and nowhere else.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .user_agent("CreaCore")
        .build()
        .into();
    let stop = agent.clone();
    let result = stoppable(cancel, move || stop.shutdown(), || exchange(&agent, request, key, cancel, on_text));
    // Stopping breaks the connection, which is not a failure then.
    result.map_err(|error| if cancel.load(Ordering::Relaxed) { AppError::Cancelled } else { error })
}

fn exchange(agent: &ureq::Agent, request: AiRequest, key: Option<String>, cancel: &AtomicBool, on_text: &dyn Fn(String) -> bool) -> AppResult<u16> {
    let mut headers: Vec<(&str, String)> = vec![];
    if request.style == Style::Anthropic {
        headers.push(("anthropic-version", "2023-06-01".into()));
    }
    if let Some(key) = &key {
        headers.push(match request.style {
            Style::Openai => ("authorization", format!("Bearer {key}")),
            Style::Anthropic => ("x-api-key", key.clone()),
        });
    }
    let answer = match request.body {
        Some(body) => headers.iter().fold(agent.post(&request.url).header("content-type", "application/json"), |r, (k, v)| r.header(*k, v)).send(body),
        None => headers.iter().fold(agent.get(&request.url), |r, (k, v)| r.header(*k, v)).call(),
    };
    let mut answer = answer.map_err(|e| AppError::Command(format!("no answer from {}: {e}", origin_of(&request.url).unwrap_or_default())))?;
    let status = answer.status().as_u16();
    let mut reader = answer.body_mut().as_reader();
    let mut buffer = [0u8; 16 * 1024];
    // Bytes of a character that is not complete yet.
    let mut rest: Vec<u8> = vec![];
    let mut all = 0usize;
    while !cancel.load(Ordering::Relaxed) {
        let n = reader.read(&mut buffer).map_err(|e| AppError::Command(format!("the answer broke off: {e}")))?;
        if n == 0 {
            break;
        }
        all += n;
        if all > 60 * 1024 * 1024 {
            return Err(AppError::Command("the answer is too large".into()));
        }
        rest.extend_from_slice(&buffer[..n]);
        let mut text = take_text(&mut rest);
        // Some servers repeat what they were sent in an error.
        if let Some(key) = key.as_deref().filter(|_| status >= 300) {
            text = text.replace(key, "(key)");
        }
        if !text.is_empty() && !on_text(text) {
            break;
        }
    }
    Ok(status)
}

/// Takes the text that is complete from the front; bytes that are no text become `\u{fffd}`.
fn take_text(bytes: &mut Vec<u8>) -> String {
    let keep = match std::str::from_utf8(bytes) {
        Err(e) if e.error_len().is_none() => bytes.len() - e.valid_up_to(),
        _ => 0,
    };
    let rest = bytes.split_off(bytes.len() - keep);
    let text = String::from_utf8_lossy(bytes).into_owned();
    *bytes = rest;
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    #[test]
    fn a_key_only_goes_where_it_belongs() {
        let key = || Some(StoredKey { key: "sk-1".into(), origin: "https://api.openai.com".into() });
        assert_eq!(key_for(key(), "https://api.openai.com/v1/models").unwrap().as_deref(), Some("sk-1"));
        for other in ["https://api.openai.com.evil.test/v1", "http://api.openai.com/v1", "https://api.openai.com:444/v1", "https://api.openai.com@evil.test/", "file:///c:/x", "https://evil.test/https://api.openai.com"] {
            assert!(key_for(key(), other).is_err(), "{other}");
        }
        assert_eq!(key_for(None, "http://localhost:11434/v1").unwrap(), None);
        assert!(is_private("http://127.0.0.1:1234") && is_private("http://localhost:1234") && !is_private("http://192.168.1.4:1234") && !is_private("http://localhost.evil.test"));
        assert!(checked_id("../x").is_err() && checked_id("mcp token").is_err());
    }

    #[test]
    fn a_cancelled_request_does_not_wait_for_the_model() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", server.local_addr().unwrap());
        // Takes the request and never answers.
        let silent = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut bytes = Vec::new();
            let _ = std::io::Read::read_to_end(&mut stream, &mut bytes);
        });
        let cancel = AtomicBool::new(false);
        let began = std::time::Instant::now();
        std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(300));
                cancel.store(true, Ordering::Relaxed);
            });
            let request = AiRequest { id: "a".into(), connection: "c".into(), style: Style::Openai, url, body: Some("{}".into()) };
            assert!(matches!(send_with(request, None, &cancel, &|_| true), Err(AppError::Cancelled)));
        });
        assert!(began.elapsed() < Duration::from_secs(10));
        silent.join().unwrap();
    }

    #[test]
    fn characters_are_not_cut_in_half() {
        let mut bytes = "é".as_bytes()[..1].to_vec();
        assert_eq!(take_text(&mut bytes), "");
        bytes.push("é".as_bytes()[1]);
        bytes.push(b'x');
        assert_eq!(take_text(&mut bytes), "éx");
        assert!(bytes.is_empty());
    }

    #[test]
    fn streams_an_answer_without_following_redirects() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let mut seen = vec![];
            for answer in ["HTTP/1.1 200 OK\r\ncontent-length: 11\r\nconnection: close\r\n\r\ndata: h\u{e9}!!", "HTTP/1.1 302 Found\r\nlocation: http://127.0.0.1:1/\r\ncontent-length: 7\r\nconnection: close\r\n\r\nsk-12 x"] {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    let lower = line.to_lowercase();
                    if let Some(n) = lower.strip_prefix("content-length:") {
                        length = n.trim().parse().unwrap();
                    }
                    seen.push(line.trim().to_string());
                    if line.trim().is_empty() {
                        break;
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                stream.write_all(answer.as_bytes()).unwrap();
            }
            seen
        });
        let ask = || {
            let text = Mutex::new(String::new());
            let request = AiRequest { id: "1".into(), connection: "a".into(), style: Style::Openai, url: format!("http://127.0.0.1:{port}/v1"), body: Some("{}".into()) };
            let status = send_with(request, Some("sk-12".into()), &AtomicBool::new(false), &|t| {
                text.locked().push_str(&t);
                true
            })
            .unwrap();
            (status, text.into_inner().unwrap())
        };
        assert_eq!(ask(), (200, "data: hé!!".into()));
        assert_eq!(ask(), (302, "(key) x".into()));
        assert!(server.join().unwrap().iter().any(|l| l.eq_ignore_ascii_case("authorization: Bearer sk-12")));
    }
}

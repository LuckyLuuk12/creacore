//! Spotify accounts and the Web API (docs/decisions/0034).
//!
//! Sign-in is OAuth with PKCE in the user's browser, redirected to a
//! loopback port this process listens on. Refresh tokens are kept in the
//! operating system's credential store; access tokens only in memory. The
//! webview never sees either: it asks for data and changes through the
//! commands below, which send requests to `api.spotify.com` only.
//!
//! On purpose there is no way here to remove or replace a playlist's items:
//! playlists are reordered with Spotify's "move a range" request only, so an
//! interrupted reorder can never lose songs or their "added" dates.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::util::Locked;

const AUTHORIZE: &str = "https://accounts.spotify.com/authorize";
const TOKEN: &str = "https://accounts.spotify.com/api/token";
const API: &str = "https://api.spotify.com/v1";
const KEYRING_SERVICE: &str = "CreaCore Spotify";

/// The loopback address Spotify sends the browser back to. Register exactly
/// this redirect URI in the Spotify app (developer.spotify.com/dashboard).
pub const REDIRECT_PORT: u16 = 43821;
pub fn redirect_uri() -> String {
    format!("http://127.0.0.1:{REDIRECT_PORT}/callback")
}

const SCOPES: &str = "playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public user-read-private user-read-playback-state user-modify-playback-state";

/// A client ID built into the app, if the build provides one.
pub fn built_in_client_id() -> Option<&'static str> {
    option_env!("CREACORE_SPOTIFY_CLIENT_ID").filter(|id| !id.is_empty())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyAccount {
    pub id: String,
    pub name: String,
    /// `premium`, `free`, ...: playing from the app needs Premium.
    pub product: Option<String>,
    pub image: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Stored {
    refresh_token: String,
    client_id: String,
}

struct Access {
    token: String,
    expires: Instant,
}

#[derive(Default)]
pub struct Spotify {
    access: Mutex<HashMap<String, Access>>,
    /// Held while a login is renewed: a second renewal would use a token that the first one replaced.
    renewing: Mutex<()>,
    cancel: AtomicBool,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .http_status_as_error(false)
        .user_agent("CreaCore")
        .build()
        .into()
}

fn random_text(len: usize) -> AppResult<String> {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
    let mut bytes = vec![0u8; len];
    getrandom::fill(&mut bytes).map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(bytes.iter().map(|b| CHARS[*b as usize % CHARS.len()] as char).collect())
}

fn encode(part: &str) -> String {
    part.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn decode(part: &str) -> String {
    let bytes = part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
                if let Some(b) = hex {
                    out.push(b);
                    i += 3;
                    continue;
                }
                out.push(b'%');
            }
            b'+' => out.push(b' '),
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_of(target: &str) -> HashMap<String, String> {
    let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
    query.split('&').filter_map(|pair| pair.split_once('=')).map(|(k, v)| (decode(k), decode(v))).collect()
}

fn error_message(body: &Value) -> Option<String> {
    let e = body.get("error")?;
    if let Some(message) = e.get("message").and_then(Value::as_str) {
        return Some(message.to_string());
    }
    let text = e.as_str()?;
    Some(body.get("error_description").and_then(Value::as_str).map(|d| format!("{text}: {d}")).unwrap_or_else(|| text.to_string()))
}

fn token_request(form: &[(&str, &str)]) -> AppResult<Value> {
    let mut response = agent().post(TOKEN).send_form(form.iter().copied()).map_err(|e| AppError::Command(format!("cannot reach Spotify: {e}")))?;
    let status = response.status().as_u16();
    let body: Value = response.body_mut().read_json().unwrap_or(Value::Null);
    if (200..300).contains(&status) {
        Ok(body)
    } else {
        Err(AppError::Command(format!("Spotify refused the sign-in: {}", error_message(&body).unwrap_or_else(|| status.to_string()))))
    }
}

fn store(account: &str, stored: &Stored) -> AppResult<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account).map_err(|e| AppError::Command(format!("the credential store is not available: {e}")))?;
    let json = serde_json::to_string(stored).map_err(|e| AppError::Internal(e.to_string()))?;
    entry.set_password(&json).map_err(|e| AppError::Command(format!("could not save the login in the credential store: {e}")))
}

fn load(account: &str) -> AppResult<Stored> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account).map_err(|e| AppError::Command(format!("the credential store is not available: {e}")))?;
    let json = entry.get_password().map_err(|_| AppError::Command("this Spotify account is signed out: sign in again".into()))?;
    serde_json::from_str(&json).map_err(|_| AppError::Command("the stored Spotify login is damaged: sign in again".into()))
}

/// Answers the browser that came back to the loopback address.
fn reply(mut stream: &TcpStream, ok: bool, text: &str) {
    let title = if ok { "Signed in to Spotify" } else { "Spotify sign-in failed" };
    let html = format!(
        "<!doctype html><meta charset=utf-8><title>{title}</title><body style=\"font:16px system-ui;background:#121212;color:#eee;display:grid;place-items:center;height:90vh\"><div><h2>{title}</h2><p>{text}</p></div>"
    );
    let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len());
}

impl Spotify {
    /// Stops a sign-in that waits for the browser.
    pub fn cancel_sign_in(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    /// Opens Spotify's sign-in page with `open` and waits (up to five minutes) for the browser to come back.
    pub fn sign_in(&self, client_id: &str, open: impl FnOnce(&str) -> AppResult<()>) -> AppResult<SpotifyAccount> {
        let client_id = client_id.trim();
        if client_id.len() < 16 || !client_id.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(AppError::InvalidArgument("that is not a Spotify client ID".into()));
        }
        self.cancel.store(false, Ordering::SeqCst);
        let listener = TcpListener::bind(("127.0.0.1", REDIRECT_PORT))
            .map_err(|e| AppError::Command(format!("port {REDIRECT_PORT} is in use, so Spotify cannot send the browser back ({e}); close what uses it and try again")))?;
        listener.set_nonblocking(true)?;

        let verifier = random_text(64)?;
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let state = random_text(24)?;
        let url = format!(
            "{AUTHORIZE}?client_id={}&response_type=code&redirect_uri={}&code_challenge_method=S256&code_challenge={challenge}&state={state}&scope={}&show_dialog=true",
            encode(client_id),
            encode(&redirect_uri()),
            encode(SCOPES)
        );
        open(&url)?;

        let started = Instant::now();
        let code = loop {
            if self.cancel.load(Ordering::SeqCst) {
                return Err(AppError::Command("sign-in cancelled".into()));
            }
            if started.elapsed() > Duration::from_secs(300) {
                return Err(AppError::Command("sign-in timed out: the browser did not come back within five minutes".into()));
            }
            let (stream, _) = match listener.accept() {
                Ok(pair) => pair,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(100));
                    continue;
                }
                Err(e) => return Err(e.into()),
            };
            // Browsers also open connections they send nothing over: those must not end the sign-in.
            let mut line = String::new();
            let read = stream
                .set_nonblocking(false)
                .and_then(|_| stream.set_read_timeout(Some(Duration::from_secs(5))))
                .and_then(|_| BufReader::new((&stream).take(16 * 1024)).read_line(&mut line));
            if read.is_err() {
                continue;
            }
            let target = line.split_whitespace().nth(1).unwrap_or("");
            if !target.starts_with("/callback") {
                let _ = write!(&stream, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                continue;
            }
            let query = query_of(target);
            if query.get("state") != Some(&state) {
                reply(&stream, false, "This answer does not belong to the sign-in CreaCore started.");
                continue;
            }
            if let Some(error) = query.get("error") {
                reply(&stream, false, "You can close this tab.");
                return Err(AppError::Command(if error == "access_denied" { "sign-in was cancelled in the browser".into() } else { format!("Spotify answered: {error}") }));
            }
            let Some(code) = query.get("code").cloned() else {
                reply(&stream, false, "Spotify sent no code.");
                return Err(AppError::Command("Spotify sent no sign-in code".into()));
            };
            reply(&stream, true, "You can close this tab and go back to CreaCore.");
            break code;
        };
        drop(listener);

        let redirect = redirect_uri();
        let tokens = token_request(&[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", &redirect), ("client_id", client_id), ("code_verifier", &verifier)])?;
        let access = tokens.get("access_token").and_then(Value::as_str).ok_or_else(|| AppError::Command("Spotify sent no access token".into()))?.to_string();
        let refresh = tokens.get("refresh_token").and_then(Value::as_str).ok_or_else(|| AppError::Command("Spotify sent no refresh token".into()))?.to_string();
        let expires = tokens.get("expires_in").and_then(Value::as_u64).unwrap_or(3600);

        let mut me = agent().get(&format!("{API}/me")).header("Authorization", &format!("Bearer {access}")).call().map_err(|e| AppError::Command(format!("cannot reach Spotify: {e}")))?;
        let status = me.status().as_u16();
        let me: Value = me.body_mut().read_json().unwrap_or(Value::Null);
        if !(200..300).contains(&status) {
            let hint = if status == 403 {
                " (a Spotify app on the Personal tier only works for its owner, who needs Premium, and up to five users added under User Management in the developer dashboard)"
            } else {
                ""
            };
            return Err(AppError::Command(format!("Spotify refused to tell who signed in: {}{hint}", error_message(&me).unwrap_or_else(|| status.to_string()))));
        }
        let account = account_of(&me)?;
        store(&account.id, &Stored { refresh_token: refresh, client_id: client_id.to_string() })?;
        self.access.locked().insert(account.id.clone(), Access { token: access, expires: Instant::now() + Duration::from_secs(expires.saturating_sub(60)) });
        Ok(account)
    }

    pub fn sign_out(&self, account: &str) -> AppResult<()> {
        self.access.locked().remove(account);
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, account) {
            let _ = entry.delete_credential();
        }
        Ok(())
    }

    /// A token for requests, but not `refused`, which Spotify no longer takes.
    fn token(&self, account: &str, refused: Option<&str>) -> AppResult<String> {
        let known = || self.access.locked().get(account).filter(|a| a.expires > Instant::now() && Some(a.token.as_str()) != refused).map(|a| a.token.clone());
        if let Some(token) = known() {
            return Ok(token);
        }
        let _renewing = self.renewing.locked();
        // Another request may have renewed it just now.
        if let Some(token) = known() {
            return Ok(token);
        }
        let stored = load(account)?;
        let tokens = token_request(&[("grant_type", "refresh_token"), ("refresh_token", &stored.refresh_token), ("client_id", &stored.client_id)])
            .map_err(|e| AppError::Command(format!("{e}. Sign in to this Spotify account again.")))?;
        let token = tokens.get("access_token").and_then(Value::as_str).ok_or_else(|| AppError::Command("Spotify sent no access token".into()))?.to_string();
        let expires = tokens.get("expires_in").and_then(Value::as_u64).unwrap_or(3600);
        // Spotify may rotate the refresh token.
        if let Some(refresh) = tokens.get("refresh_token").and_then(Value::as_str) {
            if refresh != stored.refresh_token {
                store(account, &Stored { refresh_token: refresh.to_string(), client_id: stored.client_id })?;
            }
        }
        self.access.locked().insert(account.to_string(), Access { token: token.clone(), expires: Instant::now() + Duration::from_secs(expires.saturating_sub(60)) });
        Ok(token)
    }

    /// One Web API request, with token renewal, waiting out rate limits and retrying brief server errors.
    /// Returns the status and the body (Null when empty).
    pub fn request(&self, account: &str, method: &str, path: &str, body: Option<&Value>) -> AppResult<(u16, Value)> {
        let url = format!("{API}/{path}");
        // Songs would be added twice when only the answer to a request got lost.
        let repeatable = method != "POST";
        let mut renewed = false;
        let mut attempt = 0;
        loop {
            attempt += 1;
            let token = self.token(account, None)?;
            let auth = format!("Bearer {token}");
            let agent = agent();
            let result = match (method, body) {
                ("GET", _) => agent.get(&url).header("Authorization", &auth).call(),
                ("PUT", Some(b)) => agent.put(&url).header("Authorization", &auth).send_json(b),
                ("PUT", None) => agent.put(&url).header("Authorization", &auth).header("Content-Length", "0").send_empty(),
                ("POST", Some(b)) => agent.post(&url).header("Authorization", &auth).send_json(b),
                _ => return Err(AppError::InvalidArgument(format!("unsupported request {method}"))),
            };
            let mut response = match result {
                Ok(r) => r,
                Err(e) if repeatable && attempt < 3 => {
                    log::warn!("Spotify request failed, retrying: {e}");
                    std::thread::sleep(Duration::from_millis(500 * attempt));
                    continue;
                }
                Err(e) if repeatable => return Err(AppError::Command(format!("cannot reach Spotify: {e}"))),
                Err(e) => return Err(AppError::Command(format!("no answer from Spotify, so look first whether it was done before trying again: {e}"))),
            };
            let status = response.status().as_u16();
            let retry_after = response.headers().get("retry-after").and_then(|v| v.to_str().ok()?.parse::<u64>().ok());
            let text = response.body_mut().read_to_string().unwrap_or_default();
            let value: Value = if text.trim().is_empty() { Value::Null } else { serde_json::from_str(&text).unwrap_or(Value::String(text)) };
            match status {
                401 if !renewed => {
                    renewed = true;
                    self.token(account, Some(&token))?;
                }
                429 if attempt < 8 => {
                    let wait = retry_after.unwrap_or(2).clamp(1, 60);
                    log::info!("Spotify rate limit: waiting {wait} s");
                    std::thread::sleep(Duration::from_secs(wait));
                }
                500..=599 if repeatable && attempt < 4 => std::thread::sleep(Duration::from_millis(800 * attempt)),
                _ => return Ok((status, value)),
            }
        }
    }

    /// A request that must succeed.
    fn ok(&self, account: &str, method: &str, path: &str, body: Option<&Value>) -> AppResult<Value> {
        let (status, value) = self.request(account, method, path, body)?;
        if (200..300).contains(&status) {
            return Ok(value);
        }
        let message = error_message(&value).unwrap_or_else(|| format!("Spotify answered {status}"));
        if status == 404 {
            return Err(AppError::NotFound(format!("{message} (not found)")));
        }
        Err(AppError::Command(match status {
            403 => format!("{message} (Spotify does not allow this for this account or this Spotify app; apps can only change playlists the account owns or collaborates on)"),
            _ => message,
        }))
    }

    /// Moves `length` items starting at `start` to before `before`, as one step. Returns the new snapshot ID.
    pub fn move_items(&self, account: &str, playlist: &str, start: u32, before: u32, length: u32, snapshot: Option<&str>) -> AppResult<String> {
        check_id(playlist)?;
        let mut body = json!({ "range_start": start, "insert_before": before, "range_length": length });
        if let Some(snapshot) = snapshot {
            body["snapshot_id"] = json!(snapshot);
        }
        let result = self.with_items_path(playlist, |items| self.ok(account, "PUT", &format!("playlists/{playlist}/{items}"), Some(&body)))?;
        Ok(result.get("snapshot_id").and_then(Value::as_str).unwrap_or_default().to_string())
    }

    /// Adds items (never removes any). Returns the new snapshot ID.
    pub fn add_items(&self, account: &str, playlist: &str, uris: &[String], position: Option<u32>) -> AppResult<String> {
        check_id(playlist)?;
        if uris.is_empty() || uris.len() > 100 || !uris.iter().all(|u| u.starts_with("spotify:track:") || u.starts_with("spotify:episode:")) {
            return Err(AppError::InvalidArgument("only up to 100 Spotify track or episode URIs can be added at once".into()));
        }
        let mut body = json!({ "uris": uris });
        if let Some(position) = position {
            body["position"] = json!(position);
        }
        let result = self.with_items_path(playlist, |items| self.ok(account, "POST", &format!("playlists/{playlist}/{items}"), Some(&body)))?;
        Ok(result.get("snapshot_id").and_then(Value::as_str).unwrap_or_default().to_string())
    }

    /// A playlist's `tracks` became `items` in February 2026; older API versions only know `tracks`.
    fn with_items_path(&self, _playlist: &str, run: impl Fn(&str) -> AppResult<Value>) -> AppResult<Value> {
        match run("items") {
            Err(AppError::NotFound(m)) => run("tracks").map_err(|e| if matches!(e, AppError::NotFound(_)) { AppError::NotFound(m) } else { e }),
            other => other,
        }
    }
}

fn account_of(me: &Value) -> AppResult<SpotifyAccount> {
    let id = me.get("id").and_then(Value::as_str).ok_or_else(|| AppError::Command("Spotify sent no user ID".into()))?.to_string();
    Ok(SpotifyAccount {
        name: me.get("display_name").and_then(Value::as_str).filter(|n| !n.is_empty()).unwrap_or(&id).to_string(),
        product: me.get("product").and_then(Value::as_str).map(str::to_string),
        image: me.get("images").and_then(Value::as_array).and_then(|i| i.last()).and_then(|i| i.get("url")).and_then(Value::as_str).map(str::to_string),
        id,
    })
}

/// Spotify IDs are base62.
pub fn check_id(id: &str) -> AppResult<()> {
    if !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric()) {
        Ok(())
    } else {
        Err(AppError::InvalidArgument(format!("not a Spotify ID: {id}")))
    }
}

/// Paths the webview may read (GET only): the user's playlists and the music in them.
pub fn check_read_path(path: &str) -> AppResult<()> {
    let (route, query) = path.split_once('?').unwrap_or((path, ""));
    let parts: Vec<&str> = route.split('/').collect();
    let id = |s: &str| check_id(s).is_ok();
    let allowed = match parts.as_slice() {
        ["me"] | ["me", "playlists"] | ["me", "player"] | ["me", "player", "devices"] | ["me", "tracks"] => true,
        ["playlists", p] => id(p),
        ["playlists", p, "tracks" | "items"] => id(p),
        ["artists"] | ["albums"] | ["tracks"] | ["audio-features"] => true,
        ["artists", a] => id(a),
        ["users", u, "playlists"] => !u.is_empty() && u.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')),
        _ => false,
    };
    let query_ok = query.chars().all(|c| c.is_ascii_alphanumeric() || "=&,()._-%:".contains(c));
    if allowed && query_ok {
        Ok(())
    } else {
        Err(AppError::InvalidArgument(format!("not a readable Spotify path: {path}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_reading_paths_are_allowed() {
        assert!(check_read_path("me/playlists?limit=50&offset=0").is_ok());
        assert!(check_read_path("playlists/37i9dQZF1DXcBWIGoYBM5M/tracks?fields=items(track(id,name)),next&limit=100").is_ok());
        assert!(check_read_path("artists?ids=0OdUWJ0sBjDrqHygGUXeCF,1vCWHaC5f2uS3yhpwWbIA6").is_ok());
        assert!(check_read_path("playlists/x/../../me").is_err());
        assert!(check_read_path("me/player/play").is_err());
        assert!(check_read_path("playlists/abc/followers").is_err());
        assert!(check_read_path("me?x=<script>").is_err());
        assert!(check_read_path("artists/0OdUWJ0sBjDrqHygGUXeCF").is_ok());
        assert!(check_id("37i9dQZF1DXcBWIGoYBM5M").is_ok());
        assert!(check_id("a/b").is_err());
    }

    #[test]
    fn reads_the_redirect() {
        let q = query_of("/callback?code=AQB%2Dx&state=abc");
        assert_eq!(q.get("code").map(String::as_str), Some("AQB-x"));
        assert_eq!(q.get("state").map(String::as_str), Some("abc"));
        assert_eq!(encode("a b/c"), "a%20b%2Fc");
        assert_eq!(random_text(64).unwrap().len(), 64);
    }
}

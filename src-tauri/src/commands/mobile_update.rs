//! Updates for the Android app (docs/decisions/0042). Tauri's updater plugin
//! has no Android support, so this does its part: read the same `latest.json`
//! the desktop app reads, download the APK it names and check it against the
//! updater's public key before anything can install it.
//!
//! What protects the download:
//! - Only HTTPS, on every redirect, and only release downloads of the
//!   repository the update endpoint belongs to.
//! - The frontend never names a URL: it asks for "the update the last check
//!   found", which the check stored here.
//! - The APK's minisign signature (made in CI with the updater's private key)
//!   is checked while it downloads. A file that fails is deleted; only a
//!   verified file gets the name the installer reads (`updates/update.apk`).
//! - MainActivity then checks that the APK is this app, signed with the same
//!   certificate, and newer, before Android's own installer (which checks
//!   the certificate again) is shown.

use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use minisign_verify::{PublicKey, Signature};
use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};
use crate::util::Locked;

/// The `latest.json` platform key of the Android APK.
pub const PLATFORM: &str = "android-universal";
/// Larger answers are not an update manifest.
const MAX_MANIFEST: u64 = 1024 * 1024;
/// Larger downloads are not a CreaCore APK.
const MAX_APK: u64 = 1024 * 1024 * 1024;

/// The update the last check found: only this one can be downloaded.
#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<UpdateEntry>>);

#[derive(Clone, Debug, PartialEq)]
pub struct UpdateEntry {
    pub version: String,
    pub url: String,
    pub signature: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    notes: Option<String>,
    date: Option<String>,
}

struct Config {
    pubkey: String,
    endpoint: String,
}

/// The updater settings release builds carry (`plugins.updater`).
fn config(app: &AppHandle) -> Option<Config> {
    let updater = app.config().plugins.0.get("updater")?;
    let pubkey = updater.get("pubkey")?.as_str()?.trim().to_string();
    let endpoint = updater.get("endpoints")?.as_array()?.first()?.as_str()?.to_string();
    (!pubkey.is_empty() && endpoint.starts_with("https://")).then_some(Config { pubkey, endpoint })
}

/// Whether this build can update itself.
#[tauri::command]
pub fn mobile_update_available(app: AppHandle) -> bool {
    cfg!(target_os = "android") && config(&app).is_some()
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .https_only(true)
        .max_redirects(5)
        .timeout_connect(Some(Duration::from_secs(20)))
        // How long nothing may arrive. A limit for all of it would never let a slow connection finish.
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_per_read(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        .user_agent("CreaCore")
        .build()
        .into()
}

fn get(url: &str) -> AppResult<ureq::http::Response<ureq::Body>> {
    let response = agent().get(url).call().map_err(|e| AppError::Command(format!("cannot reach the update server: {e}")))?;
    match response.status().as_u16() {
        200..=299 => Ok(response),
        code => Err(AppError::Command(format!("the update server answered {code}"))),
    }
}

/// Release downloads of the endpoint's repository:
/// `https://github.com/owner/repo/releases/latest/download/latest.json`
/// allows `https://github.com/owner/repo/releases/download/...`.
fn download_prefix(endpoint: &str) -> Option<String> {
    let index = endpoint.find("/releases/")?;
    let base = &endpoint[..index];
    base.starts_with("https://github.com/").then(|| format!("{base}/releases/download/"))
}

/// The update `manifest` offers over `current`, if it is newer and its
/// download is one this endpoint may serve.
pub fn pick_update(manifest: &Value, endpoint: &str, current: &str) -> AppResult<Option<UpdateEntry>> {
    let invalid = |what: &str| AppError::Command(format!("the update manifest is invalid: {what}"));
    let version = manifest.get("version").and_then(Value::as_str).ok_or_else(|| invalid("no version"))?;
    let newer = semver::Version::parse(version.trim_start_matches('v')).map_err(|_| invalid("bad version"))?;
    let installed = semver::Version::parse(current).map_err(|_| invalid("bad current version"))?;
    if newer <= installed {
        return Ok(None);
    }
    // A release goes out before every platform has built: no APK yet means no update yet.
    let Some(entry) = manifest.get("platforms").and_then(|p| p.get(PLATFORM)) else {
        return Ok(None);
    };
    let url = entry.get("url").and_then(Value::as_str).ok_or_else(|| invalid("no download URL"))?;
    let signature = entry.get("signature").and_then(Value::as_str).ok_or_else(|| invalid("no signature"))?;
    let prefix = download_prefix(endpoint).ok_or_else(|| invalid("unexpected endpoint"))?;
    if !url.starts_with(&prefix) || url.contains("..") || !url.ends_with(".apk") {
        return Err(invalid("the download is not a release of this app"));
    }
    Ok(Some(UpdateEntry { version: version.to_string(), url: url.to_string(), signature: signature.to_string() }))
}

/// Checks for a newer version; remembers it for `mobile_update_download`.
#[tauri::command]
pub async fn mobile_update_check(app: AppHandle, pending: State<'_, PendingUpdate>) -> AppResult<Option<UpdateInfo>> {
    let config = config(&app).ok_or_else(|| AppError::Command("this build has no updater".into()))?;
    let current = app.package_info().version.to_string();
    let endpoint = config.endpoint.clone();
    let manifest: Value = tauri::async_runtime::spawn_blocking(move || {
        get(&endpoint)?
            .body_mut()
            .with_config()
            .limit(MAX_MANIFEST)
            .read_json::<Value>()
            .map_err(|e| AppError::Command(format!("cannot read the update manifest: {e}")))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))??;
    let entry = pick_update(&manifest, &config.endpoint, &current)?;
    let info = entry.as_ref().map(|e| UpdateInfo {
        version: e.version.clone(),
        current_version: current.clone(),
        notes: manifest.get("notes").and_then(Value::as_str).filter(|n| !n.is_empty()).map(str::to_string),
        date: manifest.get("pub_date").and_then(Value::as_str).map(str::to_string),
    });
    *pending.0.locked() = entry;
    Ok(info)
}

fn decode_base64(text: &str, what: &str) -> AppResult<String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(text.trim())
        .map_err(|_| AppError::Command(format!("the update {what} is not valid")))?;
    String::from_utf8(bytes).map_err(|_| AppError::Command(format!("the update {what} is not valid")))
}

/// Copies `body` to `out` while checking it against `signature` (both in
/// the base64 form Tauri's signer writes). Errors when it does not match.
pub fn copy_verified(
    body: &mut impl Read,
    out: &mut impl Write,
    pubkey: &str,
    signature: &str,
    total: Option<u64>,
    mut progress: impl FnMut(f64),
) -> AppResult<()> {
    let key = PublicKey::decode(&decode_base64(pubkey, "key")?).map_err(|_| AppError::Command("the updater key is not valid".into()))?;
    let signature = Signature::decode(&decode_base64(signature, "signature")?).map_err(|_| AppError::Command("the update signature is not valid".into()))?;
    let mut verifier = key
        .verify_stream(&signature)
        .map_err(|_| AppError::Command("the update was not signed with this app's updater key".into()))?;
    let mut buffer = vec![0u8; 256 * 1024];
    let mut received: u64 = 0;
    loop {
        let read = body.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        received += read as u64;
        if received > MAX_APK {
            return Err(AppError::Command("the update download is too large".into()));
        }
        verifier.update(&buffer[..read]);
        out.write_all(&buffer[..read])?;
        if let Some(total) = total.filter(|t| *t > 0) {
            progress((received as f64 / total as f64).min(1.0));
        }
    }
    verifier
        .finalize()
        .map_err(|_| AppError::Command("the update download does not match its signature, so it was deleted".into()))
}

/// Where the verified APK goes; MainActivity reads the same file (`cacheDir/updates/update.apk`).
fn update_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?.join("updates");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Downloads and verifies the update the last check found. Progress goes to
/// `on_progress` (0..1). Only a verified APK is kept.
#[tauri::command]
pub async fn mobile_update_download(app: AppHandle, pending: State<'_, PendingUpdate>, on_progress: Channel<f64>) -> AppResult<()> {
    let config = config(&app).ok_or_else(|| AppError::Command("this build has no updater".into()))?;
    let entry = pending.0.locked().clone().ok_or_else(|| AppError::Command("check for updates first".into()))?;
    let dir = update_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let ready = dir.join("update.apk");
        let partial = dir.join("update.apk.part");
        let _ = std::fs::remove_file(&ready);
        let result = (|| {
            let mut response = get(&entry.url)?;
            let total = response
                .headers()
                .get("content-length")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<u64>().ok());
            let mut file = std::fs::File::create(&partial)?;
            let mut body = response.body_mut().as_reader();
            copy_verified(&mut body, &mut file, &config.pubkey, &entry.signature, total, |p| {
                let _ = on_progress.send(p);
            })?;
            file.sync_all()?;
            drop(file);
            std::fs::rename(&partial, &ready)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&partial);
        }
        result
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ENDPOINT: &str = "https://github.com/owner/repo/releases/latest/download/latest.json";

    fn manifest(url: &str) -> Value {
        json!({ "version": "1.2.0", "platforms": { PLATFORM: { "url": url, "signature": "sig" } } })
    }

    #[test]
    fn picks_newer_release_downloads_of_the_same_repository() {
        let url = "https://github.com/owner/repo/releases/download/v1.2.0/CreaCore_1.2.0_android.apk";
        let entry = pick_update(&manifest(url), ENDPOINT, "1.1.0").unwrap().unwrap();
        assert_eq!(entry.url, url);
        assert_eq!(pick_update(&manifest(url), ENDPOINT, "1.2.0").unwrap(), None);
        assert_eq!(pick_update(&manifest(url), ENDPOINT, "2.0.0").unwrap(), None);
    }

    #[test]
    fn refuses_downloads_from_elsewhere() {
        for url in [
            "https://evil.example/CreaCore.apk",
            "http://github.com/owner/repo/releases/download/v1.2.0/a.apk",
            "https://github.com/other/repo/releases/download/v1.2.0/a.apk",
            "https://github.com/owner/repo/releases/download/../../../other/x.apk",
            "https://github.com/owner/repo/releases/download/v1.2.0/a.exe",
        ] {
            assert!(pick_update(&manifest(url), ENDPOINT, "1.0.0").is_err(), "{url}");
        }
    }

    #[test]
    fn no_apk_yet_is_no_update() {
        let m = json!({ "version": "1.2.0", "platforms": {} });
        assert_eq!(pick_update(&m, ENDPOINT, "1.0.0").unwrap(), None);
    }

    // A throwaway key pair made only for this test (`tauri signer generate`), signing b"CreaCore test APK\n".
    const TEST_PUBKEY: &str = include_str!("../../tests/fixtures/update/test.key.pub");
    const TEST_SIG: &str = include_str!("../../tests/fixtures/update/payload.bin.sig");
    const PAYLOAD: &[u8] = include_bytes!("../../tests/fixtures/update/payload.bin");

    #[test]
    fn accepts_a_correctly_signed_download() {
        let mut out = Vec::new();
        copy_verified(&mut &PAYLOAD[..], &mut out, TEST_PUBKEY, TEST_SIG, None, |_| {}).unwrap();
        assert_eq!(out, PAYLOAD);
    }

    #[test]
    fn rejects_a_changed_download() {
        let mut changed = PAYLOAD.to_vec();
        changed[0] ^= 1;
        let mut out = Vec::new();
        assert!(copy_verified(&mut &changed[..], &mut out, TEST_PUBKEY, TEST_SIG, None, |_| {}).is_err());
    }
}

//! VS Code extensions: installed from Open VSX (open-vsx.org, the open
//! registry VS Code forks use; the Microsoft marketplace is licensed for
//! Microsoft products only) or from a .vsix file, unpacked into the app's
//! data folder. The frontend reads their manifests and files from here.

use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use ureq::ResponseExt;

use crate::error::{AppError, AppResult};
use crate::util::Locked;

pub const REGISTRY: &str = "https://open-vsx.org";
/// Largest .vsix downloaded or unpacked.
pub const MAX_PACKAGE: u64 = 200 * 1024 * 1024;
const MAX_UNPACKED: u64 = 600 * 1024 * 1024;
/// Largest file handed to the frontend.
const MAX_READ: u64 = 30 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    /// `publisher.name`, lower-cased: the extension's identifier.
    pub id: String,
    pub path: String,
    pub manifest: Value,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .https_only(true)
        .timeout_connect(Some(Duration::from_secs(20)))
        // How long nothing may arrive. A limit for all of it would never let a slow connection finish.
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_per_read(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        .user_agent("CreaCore")
        .build()
        .into()
}

/// Only the registry is contacted, whatever URL a response names.
fn check_url(url: &str) -> AppResult<()> {
    // With the slash after the host, so nothing further on can lead elsewhere (packages for one system have an `@` there).
    let ok = [REGISTRY, "https://openvsxorg.blob.core.windows.net"].iter().any(|host| url.strip_prefix(host).is_some_and(|rest| rest.starts_with('/')));
    let ok = ok && !url.contains(|c: char| c == '\\' || c.is_whitespace() || c.is_control());
    if ok { Ok(()) } else { Err(AppError::InvalidArgument(format!("not an Open VSX address: {url}"))) }
}

fn get(url: &str) -> AppResult<ureq::http::Response<ureq::Body>> {
    check_url(url)?;
    let response = agent().get(url).call().map_err(|e| AppError::Command(format!("cannot reach Open VSX: {e}")))?;
    if response.get_uri().scheme_str() != Some("https") {
        return Err(AppError::Command("Open VSX sent the download over an unsafe connection".into()));
    }
    match response.status().as_u16() {
        200..=299 => Ok(response),
        404 => Err(AppError::Command("not found on Open VSX".into())),
        code => Err(AppError::Command(format!("Open VSX answered {code}"))),
    }
}

pub fn get_json(url: &str) -> AppResult<Value> {
    get(url)?.body_mut().read_json::<Value>().map_err(|e| AppError::Command(format!("unexpected answer from Open VSX: {e}")))
}

pub fn get_text(url: &str) -> AppResult<String> {
    get(url)?
        .body_mut()
        .with_config()
        .limit(MAX_READ)
        .read_to_string()
        .map_err(|e| AppError::Command(format!("cannot read from Open VSX: {e}")))
}

fn encode(part: &str) -> String {
    part.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

pub fn search_url(query: &str, category: Option<&str>, offset: u32, size: u32, sort: &str) -> String {
    let sort = match sort {
        "downloads" => "downloadCount",
        "rating" => "rating",
        "date" => "timestamp",
        _ => "relevance",
    };
    let mut url = format!("{REGISTRY}/api/-/search?query={}&offset={offset}&size={}&sortBy={sort}&sortOrder=desc", encode(query), size.clamp(1, 100));
    if let Some(category) = category.filter(|c| !c.is_empty()) {
        url.push_str(&format!("&category={}", encode(category)));
    }
    url
}

pub fn details_url(namespace: &str, name: &str, version: Option<&str>) -> String {
    match version {
        Some(v) => format!("{REGISTRY}/api/{}/{}/{}", encode(namespace), encode(name), encode(v)),
        None => format!("{REGISTRY}/api/{}/{}", encode(namespace), encode(name)),
    }
}

/// The package for this system, or the one for all. Without a choice (`downloads`) there is one.
fn package_url(details: &Value) -> Option<&str> {
    let Some(packages) = details.get("downloads").and_then(Value::as_object).filter(|d| !d.is_empty()) else {
        return details.pointer("/files/download")?.as_str();
    };
    let system = match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    };
    let processor = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "arm" => "armhf",
        other => other,
    };
    packages.get(&format!("{system}-{processor}")).or_else(|| packages.get("universal"))?.as_str()
}

/// Downloads an extension's .vsix (latest or `version`) and installs it.
pub fn download_and_install(root: &Path, namespace: &str, name: &str, version: Option<&str>) -> AppResult<Installed> {
    let details = get_json(&details_url(namespace, name, version))?;
    let url = package_url(&details).ok_or_else(|| AppError::Command(format!("{namespace}.{name} has no package for this system")))?;
    let mut response = get(url)?;
    let bytes = response
        .body_mut()
        .with_config()
        .limit(MAX_PACKAGE)
        .read_to_vec()
        .map_err(|e| AppError::Command(format!("download failed: {e}")))?;
    install(root, &bytes)
}

fn plain_windows_name(name: &str) -> bool {
    !crate::util::is_device_name(name) && !name.contains(':')
}

fn safe_relative(path: &str) -> Option<PathBuf> {
    let p = Path::new(path);
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            // On Windows `a:b` is a hidden stream of `a`, and names like NUL are devices.
            Component::Normal(s) if cfg!(windows) && !plain_windows_name(&s.to_string_lossy()) => return None,
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

pub fn id_of(manifest: &Value) -> AppResult<String> {
    let publisher = manifest.get("publisher").and_then(Value::as_str).unwrap_or_default();
    let name = manifest.get("name").and_then(Value::as_str).unwrap_or_default();
    let valid = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && !s.starts_with('.');
    if !valid(publisher) || !valid(name) {
        return Err(AppError::InvalidArgument("the package has no valid publisher and name".into()));
    }
    Ok(format!("{publisher}.{name}").to_ascii_lowercase())
}

/// Unpacks a .vsix (a zip whose `extension/` folder is the extension) into
/// `root/<publisher.name>`, replacing an older version.
pub fn install(root: &Path, vsix: &[u8]) -> AppResult<Installed> {
    let mut zip = zip::ZipArchive::new(Cursor::new(vsix)).map_err(|e| AppError::InvalidArgument(format!("not a .vsix package: {e}")))?;
    let manifest: Value = {
        let mut file = zip.by_name("extension/package.json").map_err(|_| AppError::InvalidArgument("the package has no extension/package.json".into()))?;
        let mut text = String::new();
        file.by_ref().take(MAX_READ).read_to_string(&mut text)?;
        serde_json::from_str(&text).map_err(|e| AppError::InvalidArgument(format!("invalid package.json: {e}")))?
    };
    let id = id_of(&manifest)?;
    // One at a time: two of the same extension would write into one folder.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _guard = ONE_AT_A_TIME.locked();
    std::fs::create_dir_all(root)?;
    let staging = root.join(format!(".{id}.installing"));
    let _ = std::fs::remove_dir_all(&staging);
    let mut total = 0u64;
    let mut unpack = || -> AppResult<()> {
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| AppError::InvalidArgument(e.to_string()))?;
            let name = entry.name().map_err(|e| AppError::InvalidArgument(e.to_string()))?.into_owned();
            let Some(rest) = name.strip_prefix("extension/") else { continue };
            let Some(relative) = safe_relative(rest) else { continue };
            let target = staging.join(relative);
            if entry.is_dir() {
                std::fs::create_dir_all(&target)?;
                continue;
            }
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = std::fs::File::create(&target)?;
            // What is really in it counts, not the size it claims.
            total += std::io::copy(&mut entry.by_ref().take(MAX_UNPACKED - total + 1), &mut out)?;
            if total > MAX_UNPACKED {
                return Err(AppError::InvalidArgument("the package is too large".into()));
            }
        }
        Ok(())
    };
    if let Err(error) = unpack() {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    let dir = root.join(&id);
    if let Err(error) = crate::storage::atomic::replace_folder(&staging, &dir) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(AppError::Command(format!("the extension could not be replaced (is it in use?): {error}")));
    }
    Ok(Installed { id, path: dir.display().to_string(), manifest })
}

pub fn list(root: &Path) -> Vec<Installed> {
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    let mut out: Vec<Installed> = entries
        .filter_map(Result::ok)
        .filter(|e| e.path().is_dir() && !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| {
            let manifest: Value = serde_json::from_str(&std::fs::read_to_string(e.path().join("package.json")).ok()?).ok()?;
            let id = id_of(&manifest).ok()?;
            // A copied folder has the same id; only the one named after it can be used.
            (e.file_name().to_string_lossy() == id).then(|| Installed { id, path: e.path().display().to_string(), manifest })
        })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

fn dir_of(root: &Path, id: &str) -> AppResult<PathBuf> {
    let valid = !id.is_empty() && !id.starts_with('.') && id.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    if !valid {
        return Err(AppError::InvalidArgument(format!("bad extension id {id}")));
    }
    Ok(root.join(id))
}

pub fn uninstall(root: &Path, id: &str) -> AppResult<()> {
    let dir = dir_of(root, id)?;
    if dir.exists() {
        std::fs::remove_dir_all(dir)?;
    }
    Ok(())
}

/// A file of an installed extension; nothing outside its folder.
pub fn read(root: &Path, id: &str, path: &str) -> AppResult<Vec<u8>> {
    let dir = dir_of(root, id)?;
    let relative = safe_relative(path.trim_start_matches(['/', '\\'])).ok_or_else(|| AppError::InvalidArgument(format!("bad path {path}")))?;
    let file = dir.join(relative);
    let real = std::fs::canonicalize(&file)?;
    if !real.starts_with(std::fs::canonicalize(&dir)?) {
        return Err(AppError::InvalidArgument(format!("{path} is outside the extension")));
    }
    if std::fs::metadata(&real)?.len() > MAX_READ {
        return Err(AppError::InvalidArgument(format!("{path} is too large")));
    }
    Ok(std::fs::read(real)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn vsix(files: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn picks_the_package_for_this_system() {
        use serde_json::json;
        let all = ["win32-x64", "win32-arm64", "linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"].map(|s| (s.to_string(), json!(s)));
        let mut downloads = serde_json::Map::from_iter(all);
        downloads.insert("alpine-arm64".into(), json!("alpine-arm64"));
        downloads.insert("universal".into(), json!("universal"));
        let details = json!({ "files": { "download": "alpine-arm64" }, "downloads": downloads });
        if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
            assert_eq!(package_url(&details), Some("win32-x64"));
        }
        assert_eq!(package_url(&json!({ "files": { "download": "a" }, "downloads": { "alpine-arm64": "a" } })), None);
        assert_eq!(package_url(&json!({ "files": { "download": "a" }, "downloads": { "universal": "b" } })), Some("b"));
        assert_eq!(package_url(&json!({ "files": { "download": "a" } })), Some("a"));
    }

    #[test]
    fn only_open_vsx_addresses() {
        for url in ["https://open-vsx.org/api/a/b/linux-x64/1.0/file/a.b-1.0@linux-x64.vsix", "https://openvsxorg.blob.core.windows.net/a.vsix"] {
            assert!(check_url(url).is_ok(), "{url}");
        }
        for url in ["http://open-vsx.org/a", "https://open-vsx.org.example.com/a", "https://open-vsx.org@example.com/", "https://openvsxorg.blob.core.windows.net@example.com/", "https://openvsxorg.blob.core.windows.net/a\\b", "https://openvsxorg.blob.core.windows.net/a\nb"] {
            assert!(check_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn installs_lists_reads_and_removes() {
        let dir = tempfile::tempdir().unwrap();
        let package = vsix(&[
            ("extension.vsixmanifest", "<x/>"),
            ("extension/package.json", r#"{"publisher":"Acme","name":"demo","version":"1.0.0"}"#),
            ("extension/themes/dark.json", "{}"),
            ("extension/../evil.txt", "no"),
        ]);
        let installed = install(dir.path(), &package).unwrap();
        assert_eq!(installed.id, "acme.demo");
        assert!(!dir.path().join("evil.txt").exists());
        assert_eq!(list(dir.path()).len(), 1);
        assert_eq!(read(dir.path(), "acme.demo", "themes/dark.json").unwrap(), b"{}");
        assert!(read(dir.path(), "acme.demo", "../acme.demo/package.json").is_err());
        assert!(read(dir.path(), "../x", "package.json").is_err());
        // A newer version replaces the old one.
        install(dir.path(), &vsix(&[("extension/package.json", r#"{"publisher":"acme","name":"demo","version":"2.0.0"}"#)])).unwrap();
        assert_eq!(list(dir.path())[0].manifest["version"], "2.0.0");
        assert!(read(dir.path(), "acme.demo", "themes/dark.json").is_err());
        uninstall(dir.path(), "acme.demo").unwrap();
        assert!(list(dir.path()).is_empty());
    }

    #[test]
    fn refuses_bad_packages_and_foreign_urls() {
        let dir = tempfile::tempdir().unwrap();
        assert!(install(dir.path(), b"not a zip").is_err());
        assert!(install(dir.path(), &vsix(&[("extension/package.json", r#"{"name":"x"}"#)])).is_err());
        assert!(check_url("https://evil.example/x.vsix").is_err());
        assert!(check_url("https://open-vsx.org/api/a/b").is_ok());
        assert_eq!(safe_relative("lib/nul.js").is_none(), cfg!(windows));
        assert_eq!(safe_relative("a.js:x").is_none(), cfg!(windows));
        assert!(safe_relative("lib/null.js").is_some());
        assert_eq!(search_url("a b", None, 0, 500, "downloads"), "https://open-vsx.org/api/-/search?query=a%20b&offset=0&size=100&sortBy=downloadCount&sortOrder=desc");
    }
}

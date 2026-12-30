//! Tools of the converter (p2r3/convert) that are not in the installer
//! (docs/decisions/0069): large ones, and ones antivirus programs may object
//! to. The build ships a manifest with the checksum of every file; a tool is
//! downloaded from CreaCore's own releases when the user asks for it.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::util::Locked;

/// File name of the manifest in the converter's build (scripts/convert-tools.ts).
const MANIFEST: &str = "creacore-tools.json";

/// The release that holds the downloads (scripts/release.ts converter-tools).
const TAG: &str = "converter-tools";

/// Where this build was made, for forks that release their own.
const REPOSITORY: &str = match option_env!("GITHUB_REPOSITORY") {
    Some(name) => name,
    None => "LuckyLuuk12/creacore",
};

#[derive(Debug, Clone, Deserialize)]
pub struct ToolFile {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Tool {
    pub id: String,
    pub asset: String,
    pub download: u64,
    pub files: Vec<ToolFile>,
}

#[derive(Debug, Default, Deserialize)]
pub struct Manifest {
    pub tools: Vec<Tool>,
}

/// What the app shows about a tool; the names and texts come from the manifest as they are.
#[derive(Debug, Clone, Serialize)]
pub struct ToolState {
    #[serde(flatten)]
    pub about: serde_json::Value,
    pub installed: bool,
}

/// The manifest of the build in `root`. A build without one has all its tools inside.
pub fn manifest(root: &Path) -> AppResult<Manifest> {
    match std::fs::read(root.join(MANIFEST)) {
        Ok(text) => serde_json::from_slice(&text).map_err(|e| AppError::Internal(format!("{MANIFEST}: {e}"))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Manifest::default()),
        Err(e) => Err(e.into()),
    }
}

fn plain(path: &str) -> bool {
    !path.is_empty() && Path::new(path).components().all(|c| matches!(c, Component::Normal(_)))
}

/// `pandoc-5e4c7a30e0b09bb7`: the folder of this version of a tool.
fn folder(store: &Path, tool: &Tool) -> AppResult<PathBuf> {
    let name = tool.asset.strip_suffix(".zip").unwrap_or_default();
    if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') || !name.starts_with(&format!("{}-", tool.id)) {
        return Err(AppError::Internal(format!("{MANIFEST}: unexpected name {}", tool.asset)));
    }
    Ok(store.join(name))
}

/// Whether every file is there. An antivirus program can take one away at any time.
pub fn installed(store: &Path, tool: &Tool) -> bool {
    let Ok(folder) = folder(store, tool) else { return false };
    tool.files.iter().all(|f| plain(&f.path) && std::fs::metadata(folder.join(&f.path)).is_ok_and(|m| m.is_file() && m.len() == f.size))
}

pub fn list(root: &Path, store: &Path) -> AppResult<Vec<ToolState>> {
    let tools = manifest(root)?.tools;
    if tools.is_empty() {
        return Ok(vec![]);
    }
    let text = std::fs::read(root.join(MANIFEST))?;
    let mut raw: serde_json::Value = serde_json::from_slice(&text).map_err(|e| AppError::Internal(format!("{MANIFEST}: {e}")))?;
    let abouts = raw["tools"].as_array_mut().map(std::mem::take).unwrap_or_default();
    Ok(tools
        .iter()
        .zip(abouts)
        .map(|(tool, mut about)| {
            if let Some(fields) = about.as_object_mut() {
                fields.remove("files");
            }
            ToolState { about, installed: installed(store, tool) }
        })
        .collect())
}

/// Where a file that is not in the build is, if the tool it belongs to was downloaded.
pub fn find(root: &Path, store: &Path, path: &str) -> Option<PathBuf> {
    let manifest = manifest(root).ok()?;
    let tool = manifest.tools.iter().find(|t| t.files.iter().any(|f| f.path == path))?;
    if !plain(path) {
        return None;
    }
    Some(folder(store, tool).ok()?.join(path)).filter(|p| p.is_file())
}

/// Folders of `tool`, of this and of other versions.
fn folders(store: &Path, id: &str) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(store) else { return vec![] };
    let ours = |name: &str| name.strip_prefix(id).and_then(|rest| rest.strip_prefix('-')).is_some_and(|hash| !hash.is_empty() && hash.bytes().all(|b| b.is_ascii_hexdigit()));
    entries.flatten().filter(|e| ours(&e.file_name().to_string_lossy())).map(|e| e.path()).collect()
}

pub fn remove(root: &Path, store: &Path, id: &str) -> AppResult<()> {
    let manifest = manifest(root)?;
    let tool = manifest.tools.iter().find(|t| t.id == id).ok_or_else(|| AppError::InvalidArgument(format!("no tool {id}")))?;
    for old in folders(store, &tool.id) {
        std::fs::remove_dir_all(old)?;
    }
    Ok(())
}

/// Downloads that are going on, by tool.
#[derive(Default)]
pub struct Downloads(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl Downloads {
    /// Notes that a download begins; its flag turns false to stop it.
    pub fn begin(&self, id: &str) -> AppResult<Arc<AtomicBool>> {
        let mut going = self.0.locked();
        if going.contains_key(id) {
            return Err(AppError::Command("This tool is being downloaded already.".into()));
        }
        let flag = Arc::new(AtomicBool::new(true));
        going.insert(id.to_string(), flag.clone());
        Ok(flag)
    }

    pub fn end(&self, id: &str) {
        self.0.locked().remove(id);
    }

    pub fn stop(&self, id: &str) {
        if let Some(flag) = self.0.locked().get(id) {
            flag.store(false, Ordering::Relaxed);
        }
    }
}

/// Downloads a tool from CreaCore's releases into `store`.
pub fn install(root: &Path, store: &Path, id: &str, going: &AtomicBool, progress: impl Fn(u64, u64)) -> AppResult<()> {
    let manifest = manifest(root)?;
    let tool = manifest.tools.iter().find(|t| t.id == id).ok_or_else(|| AppError::InvalidArgument(format!("no tool {id}")))?;
    if installed(store, tool) {
        return Ok(());
    }
    folder(store, tool)?;
    std::fs::create_dir_all(store)?;
    let archive = store.join(format!(".download-{}", tool.asset));
    let result = download(tool, &archive, going, progress).and_then(|()| unpack(tool, &archive, store));
    let _ = std::fs::remove_file(&archive);
    result
}

fn download(tool: &Tool, to: &Path, going: &AtomicBool, progress: impl Fn(u64, u64)) -> AppResult<()> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .timeout_connect(Some(Duration::from_secs(20)))
        // How long nothing may arrive. A limit for all of it would never let a slow connection finish.
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_per_read(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        .user_agent("CreaCore")
        .build()
        .into();
    let url = format!("https://github.com/{REPOSITORY}/releases/download/{TAG}/{}", tool.asset);
    let mut response = agent.get(&url).call().map_err(|e| AppError::Command(format!("Cannot reach github.com: {e}")))?;
    match response.status().as_u16() {
        200..=299 => {}
        404 => return Err(AppError::Command("This tool is not published for this version of CreaCore.".into())),
        code => return Err(AppError::Command(format!("github.com answered {code}."))),
    }
    let mut body = response.body_mut().with_config().limit(tool.download + 1).reader();
    let mut out = File::create(to)?;
    let mut buffer = vec![0u8; 256 * 1024];
    let mut received = 0u64;
    let mut last = Instant::now();
    loop {
        if !going.load(Ordering::Relaxed) {
            return Err(AppError::Command("The download was cancelled.".into()));
        }
        let n = body.read(&mut buffer).map_err(|e| AppError::Command(format!("The download broke off: {e}")))?;
        if n == 0 {
            break;
        }
        out.write_all(&buffer[..n])?;
        received += n as u64;
        if last.elapsed() > Duration::from_millis(150) {
            progress(received, tool.download);
            last = Instant::now();
        }
    }
    progress(received, tool.download);
    Ok(())
}

fn blocked(tool: &Tool, error: impl std::fmt::Display) -> AppError {
    AppError::Command(format!("Could not store {}: {error}. An antivirus program may have blocked it.", tool.id))
}

/// Unpacks the files the manifest names, and only those, each checked against its checksum.
fn unpack(tool: &Tool, archive: &Path, store: &Path) -> AppResult<()> {
    let target = folder(store, tool)?;
    let staging = store.join(format!(".staging-{}", tool.asset));
    let _ = std::fs::remove_dir_all(&staging);
    let unpacked = unpack_into(tool, archive, &staging).and_then(|()| {
        for old in folders(store, &tool.id) {
            std::fs::remove_dir_all(old)?;
        }
        std::fs::rename(&staging, &target).map_err(|e| blocked(tool, e))
    });
    if unpacked.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    unpacked?;
    if installed(store, tool) {
        Ok(())
    } else {
        Err(blocked(tool, "files are missing"))
    }
}

fn unpack_into(tool: &Tool, archive: &Path, staging: &Path) -> AppResult<()> {
    let file = File::open(archive).map_err(|e| blocked(tool, e))?;
    let damaged = || AppError::Command("The download is damaged or is not what this version of CreaCore expects, so it was not used.".to_string());
    let mut zip = zip::ZipArchive::new(file).map_err(|_| damaged())?;
    for wanted in &tool.files {
        if !plain(&wanted.path) {
            return Err(AppError::Internal(format!("{MANIFEST}: unexpected path {}", wanted.path)));
        }
        let entry = zip.by_name(&wanted.sha256).map_err(|_| damaged())?;
        let mut bytes = Vec::new();
        entry.take(wanted.size + 1).read_to_end(&mut bytes).map_err(|_| damaged())?;
        let actual: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
        if bytes.len() as u64 != wanted.size || actual != wanted.sha256 {
            return Err(damaged());
        }
        let path = staging.join(&wanted.path);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&path, &bytes).map_err(|e| blocked(tool, e))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sha(bytes: &[u8]) -> String {
        Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
    }

    /// A build in `dir/build` with one tool, and its download.
    fn setup(dir: &Path, listed: &[u8], packed: &[u8], path: &str) -> (PathBuf, PathBuf, PathBuf) {
        let (root, store, archive) = (dir.join("build"), dir.join("store"), dir.join("demo.zip"));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&store).unwrap();
        let manifest = serde_json::json!({ "tools": [{
            "id": "demo", "label": "Demo", "asset": "demo-0123abcd.zip", "download": 1, "size": listed.len(),
            "files": [{ "path": path, "size": listed.len(), "sha256": sha(listed) }]
        }] });
        std::fs::write(root.join(MANIFEST), manifest.to_string()).unwrap();
        let mut zip = zip::ZipWriter::new(File::create(&archive).unwrap());
        zip.start_file(sha(listed), zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(packed).unwrap();
        zip.finish().unwrap();
        (root, store, archive)
    }

    #[test]
    fn unpacks_finds_and_removes_a_tool() {
        let dir = tempfile::tempdir().unwrap();
        let (root, store, archive) = setup(dir.path(), b"wasm", b"wasm", "assets/demo.wasm");
        let tool = manifest(&root).unwrap().tools.remove(0);
        // An older version, which goes away, and a tool whose name only begins the same.
        std::fs::create_dir_all(store.join("demo-99")).unwrap();
        std::fs::create_dir_all(store.join("demo-other-99")).unwrap();
        assert!(find(&root, &store, "assets/demo.wasm").is_none());
        assert!(!list(&root, &store).unwrap()[0].installed);

        unpack(&tool, &archive, &store).unwrap();
        let state = &list(&root, &store).unwrap()[0];
        assert!(state.installed && state.about["label"] == "Demo" && state.about.get("files").is_none());
        assert_eq!(std::fs::read(find(&root, &store, "assets/demo.wasm").unwrap()).unwrap(), b"wasm");
        assert!(!store.join("demo-99").exists() && store.join("demo-other-99").exists());

        // Emptied by an antivirus program: no longer there.
        std::fs::write(store.join("demo-0123abcd/assets/demo.wasm"), b"").unwrap();
        assert!(!installed(&store, &tool));
        remove(&root, &store, "demo").unwrap();
        assert!(!store.join("demo-0123abcd").exists() && store.join("demo-other-99").exists());
    }

    #[test]
    fn refuses_files_that_differ_or_leave_the_folder() {
        for (packed, path) in [(&b"evil"[..], "assets/demo.wasm"), (&b"wasm and more"[..], "assets/demo.wasm"), (&b"wasm"[..], "../outside.wasm")] {
            let dir = tempfile::tempdir().unwrap();
            let (root, store, archive) = setup(dir.path(), b"wasm", packed, path);
            let tool = manifest(&root).unwrap().tools.remove(0);
            assert!(unpack(&tool, &archive, &store).is_err());
            assert_eq!(std::fs::read_dir(&store).unwrap().count(), 0);
            assert!(!dir.path().join("outside.wasm").exists());
        }
    }

    #[test]
    fn a_build_without_a_manifest_has_everything() {
        let dir = tempfile::tempdir().unwrap();
        assert!(list(dir.path(), dir.path()).unwrap().is_empty());
    }

    /// Reads what scripts/build-convert.ts made, when it was run here.
    #[test]
    fn unpacks_the_real_downloads() {
        let resources = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        let Some(tool) = manifest(&resources.join("convert")).unwrap().tools.into_iter().find(|t| t.id == "typst") else { return };
        let archive = resources.join("convert-optional").join(&tool.asset);
        if archive.is_file() {
            let store = tempfile::tempdir().unwrap();
            unpack(&tool, &archive, store.path()).unwrap();
            assert!(installed(store.path(), &tool));
        }
    }
}

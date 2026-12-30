//! Node.js for VS Code extensions (docs/decisions/0033): finding the
//! installations on this computer, installing the current LTS release from
//! nodejs.org into the app data folder, and running the extension host
//! (`resources/vscode-node-host.cjs`) as a child process.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;

use crate::error::{AppError, AppResult};
use crate::util::{hide_window, Locked};

const DIST: &str = "https://nodejs.org/dist";
const HOST_SCRIPT: &str = include_str!("../resources/vscode-node-host.cjs");

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeRuntime {
    pub path: String,
    /// As `node --version` prints it, e.g. `v22.12.0`.
    pub version: String,
    /// Where it was found: `PATH`, `nvm`, `volta`, `CreaCore`, ...
    pub source: String,
    /// Installed by CreaCore into its data folder.
    pub managed: bool,
}

/// The version a Node.js binary reports, or None when it does not run within a few seconds.
pub fn version_of(path: &Path) -> Option<String> {
    version_line(path).filter(|v| v.starts_with('v'))
}

/// What a program answers to `--version`, or None when it does not within a few seconds.
pub fn version_line(path: &Path) -> Option<String> {
    let mut command = Command::new(path);
    command.arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    hide_window(&mut command);
    let mut child = command.spawn().ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return None,
            Ok(None) if started.elapsed() > Duration::from_secs(5) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(_) => return None,
        }
    }
    let mut out = String::new();
    child.stdout.take()?.read_to_string(&mut out).ok()?;
    Some(out.trim().to_string())
}

/// Major version of `v22.12.0`.
pub fn major(version: &str) -> u32 {
    version.trim_start_matches('v').split('.').next().and_then(|m| m.parse().ok()).unwrap_or(0)
}

fn binary_name() -> &'static str {
    if cfg!(windows) { "node.exe" } else { "node" }
}

/// Node.js binaries inside version folders, e.g. `<dir>/v20.1.0/node.exe`.
fn in_version_folders(dir: &Path, inner: &[&str]) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return vec![] };
    let mut out = vec![];
    for entry in entries.flatten() {
        let mut path = entry.path();
        for part in inner {
            path.push(part);
        }
        path.push(binary_name());
        if path.is_file() {
            out.push(path);
        }
    }
    out
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// Every Node.js this computer seems to have, newest first.
pub fn find(managed_root: &Path) -> Vec<NodeRuntime> {
    let mut candidates: Vec<(PathBuf, &str)> = vec![];
    if let Ok(found) = which::which_all(binary_name()) {
        candidates.extend(found.map(|p| (p, "PATH")));
    }
    for path in in_version_folders(managed_root, &[]) {
        candidates.push((path, "CreaCore"));
    }
    let home = env_path("HOME").or_else(|| env_path("USERPROFILE"));
    #[cfg(windows)]
    {
        for var in ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"] {
            if let Some(dir) = env_path(var) {
                candidates.push((dir.join("nodejs").join("node.exe"), "installed"));
            }
        }
        if let Some(local) = env_path("LOCALAPPDATA") {
            candidates.push((local.join("Programs").join("nodejs").join("node.exe"), "installed"));
            candidates.extend(in_version_folders(&local.join("Volta").join("tools").join("image").join("node"), &[]).into_iter().map(|p| (p, "Volta")));
            candidates.extend(in_version_folders(&local.join("fnm_multishells"), &[]).into_iter().map(|p| (p, "fnm")));
        }
        let nvm = env_path("NVM_HOME").or_else(|| env_path("APPDATA").map(|a| a.join("nvm")));
        if let Some(nvm) = nvm {
            candidates.extend(in_version_folders(&nvm, &[]).into_iter().map(|p| (p, "nvm")));
        }
        let fnm = env_path("FNM_DIR").or_else(|| env_path("APPDATA").map(|a| a.join("fnm")));
        if let Some(fnm) = fnm {
            candidates.extend(in_version_folders(&fnm.join("node-versions"), &["installation"]).into_iter().map(|p| (p, "fnm")));
        }
        if let Some(home) = &home {
            candidates.extend(in_version_folders(&home.join("scoop").join("apps"), &["current"]).into_iter().filter(|p| p.to_string_lossy().to_lowercase().contains("nodejs")).map(|p| (p, "Scoop")));
        }
    }
    #[cfg(not(windows))]
    {
        for dir in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/opt/local/bin", "/snap/bin"] {
            candidates.push((Path::new(dir).join("node"), "installed"));
        }
        if let Some(home) = &home {
            let nvm = env_path("NVM_DIR").unwrap_or_else(|| home.join(".nvm"));
            candidates.extend(in_version_folders(&nvm.join("versions").join("node"), &["bin"]).into_iter().map(|p| (p, "nvm")));
            candidates.extend(in_version_folders(&home.join(".volta").join("tools").join("image").join("node"), &["bin"]).into_iter().map(|p| (p, "Volta")));
            for fnm in [env_path("FNM_DIR"), Some(home.join(".local/share/fnm")), Some(home.join("Library/Application Support/fnm")), Some(home.join(".fnm"))].into_iter().flatten() {
                candidates.extend(in_version_folders(&fnm.join("node-versions"), &["installation", "bin"]).into_iter().map(|p| (p, "fnm")));
            }
            candidates.extend(in_version_folders(&home.join(".asdf/installs/nodejs"), &["bin"]).into_iter().map(|p| (p, "asdf")));
            candidates.extend(in_version_folders(&home.join(".local/share/mise/installs/node"), &["bin"]).into_iter().map(|p| (p, "mise")));
        }
    }

    let mut seen = std::collections::HashSet::new();
    let mut out = vec![];
    for (path, source) in candidates {
        if !path.is_file() {
            continue;
        }
        let real = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
        if !seen.insert(real.to_string_lossy().to_lowercase()) {
            continue;
        }
        if let Some(version) = version_of(&path) {
            let managed = source == "CreaCore";
            out.push(NodeRuntime { path: path.to_string_lossy().into_owned(), version, source: source.to_string(), managed });
        }
    }
    out.sort_by(|a, b| compare_versions(&b.version, &a.version));
    out
}

fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    let parts = |v: &str| v.trim_start_matches('v').split('.').map(|p| p.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>();
    parts(a).cmp(&parts(b))
}

// ---- installing ------------------------------------------------------------------------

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

fn get(url: &str) -> AppResult<ureq::http::Response<ureq::Body>> {
    if !url.starts_with(&format!("{DIST}/")) {
        return Err(AppError::InvalidArgument(format!("not a nodejs.org address: {url}")));
    }
    let response = agent().get(url).call().map_err(|e| AppError::Command(format!("cannot reach nodejs.org: {e}")))?;
    match response.status().as_u16() {
        200..=299 => Ok(response),
        code => Err(AppError::Command(format!("nodejs.org answered {code} for {url}"))),
    }
}

/// The newest LTS release, e.g. `v22.12.0`.
pub fn latest_lts() -> AppResult<String> {
    let index: Value = get(&format!("{DIST}/index.json"))?.body_mut().read_json().map_err(|e| AppError::Command(format!("unexpected answer from nodejs.org: {e}")))?;
    index
        .as_array()
        .and_then(|list| list.iter().find(|r| r.get("lts").is_some_and(|l| l.is_string())))
        .and_then(|r| r.get("version")?.as_str().map(str::to_string))
        // It becomes a folder name.
        .filter(|v| v.starts_with('v') && v.len() < 32 && v[1..].split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())))
        .ok_or_else(|| AppError::Command("nodejs.org lists no LTS release".into()))
}

/// Name of the download for this computer, e.g. `node-v22.12.0-win-x64.zip`.
pub fn archive_name(version: &str) -> AppResult<(String, String)> {
    let os = if cfg!(windows) {
        "win"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        return Err(AppError::Command("Node.js has no download for this system".into()));
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => return Err(AppError::Command(format!("Node.js has no download for {other} processors"))),
    };
    let folder = format!("node-{version}-{os}-{arch}");
    let ext = if cfg!(windows) { "zip" } else { "tar.gz" };
    Ok((format!("{folder}.{ext}"), folder))
}

fn checksum_of(shasums: &str, file: &str) -> Option<String> {
    shasums.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        let (hash, name) = (parts.next()?, parts.next()?);
        (name == file).then(|| hash.to_lowercase())
    })
}

/// Downloads the current LTS release, checks it against nodejs.org's checksums and unpacks it into `root/<version>`.
pub fn install_lts(root: &Path, progress: impl Fn(u64, Option<u64>)) -> AppResult<NodeRuntime> {
    let version = latest_lts()?;
    let (file, folder) = archive_name(&version)?;
    let target = root.join(&version);
    let binary = if cfg!(windows) { target.join("node.exe") } else { target.join("bin").join("node") };
    if binary.is_file() {
        if let Some(found) = version_of(&binary) {
            return Ok(NodeRuntime { path: binary.to_string_lossy().into_owned(), version: found, source: "CreaCore".into(), managed: true });
        }
    }
    std::fs::create_dir_all(root)?;
    let shasums = get(&format!("{DIST}/{version}/SHASUMS256.txt"))?.body_mut().read_to_string().map_err(|e| AppError::Command(e.to_string()))?;
    let expected = checksum_of(&shasums, &file).ok_or_else(|| AppError::Command(format!("nodejs.org has no checksum for {file}")))?;

    let download = root.join(format!(".download-{file}"));
    {
        let mut response = get(&format!("{DIST}/{version}/{file}"))?;
        let total = response.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse().ok());
        let mut body = response.body_mut().with_config().limit(400 * 1024 * 1024).reader();
        let mut out = std::fs::File::create(&download)?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 256 * 1024];
        let mut received = 0u64;
        let mut last = Instant::now();
        loop {
            let n = body.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            hasher.update(&buffer[..n]);
            out.write_all(&buffer[..n])?;
            received += n as u64;
            if last.elapsed() > Duration::from_millis(150) {
                progress(received, total);
                last = Instant::now();
            }
        }
        progress(received, total);
        let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if actual != expected {
            let _ = std::fs::remove_file(&download);
            return Err(AppError::Command(format!("the download of {file} is damaged (checksum mismatch)")));
        }
    }

    let staging = root.join(format!(".staging-{version}"));
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging)?;
    let unpacked = unpack(&download, &staging);
    let _ = std::fs::remove_file(&download);
    if let Err(error) = unpacked {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    let placed = crate::storage::atomic::replace_folder(&staging.join(&folder), &target);
    let _ = std::fs::remove_dir_all(&staging);
    placed?;
    let found = version_of(&binary).ok_or_else(|| AppError::Command("the installed Node.js does not start".into()))?;
    Ok(NodeRuntime { path: binary.to_string_lossy().into_owned(), version: found, source: "CreaCore".into(), managed: true })
}

#[cfg(windows)]
fn unpack(archive: &Path, into: &Path) -> AppResult<()> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(archive)?).map_err(|e| AppError::Command(format!("cannot open the Node.js package: {e}")))?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| AppError::Command(e.to_string()))?;
        let Some(relative) = entry.enclosed_name() else { continue };
        let path = into.join(relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&path)?;
        } else {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::io::copy(&mut entry, &mut std::fs::File::create(&path)?)?;
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn unpack(archive: &Path, into: &Path) -> AppResult<()> {
    let output = Command::new("tar").arg("-xzf").arg(archive).arg("-C").arg(into).output()?;
    if output.status.success() {
        Ok(())
    } else {
        Err(AppError::Command(format!("cannot unpack Node.js: {}", String::from_utf8_lossy(&output.stderr).trim())))
    }
}

// ---- the extension host process ---------------------------------------------------------

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HostEvent {
    /// One protocol message (JSON).
    Message { data: String },
    /// Other output of the process.
    Log { line: String, error: bool },
    Exit { code: Option<i32> },
}

struct Host {
    child: Arc<Mutex<Child>>,
    /// To the thread that writes to the host: one that does not read must not hold up the app.
    input: mpsc::Sender<String>,
    /// Label of the window the host works for.
    owner: String,
    /// Ends at once and with everything it started, as it has nothing to finish.
    tree: bool,
}

#[derive(Default)]
pub struct NodeHosts {
    hosts: Mutex<HashMap<u32, Host>>,
    /// Told to stop, but maybe not ended yet.
    stopping: Arc<Mutex<Vec<Arc<Mutex<Child>>>>>,
    next: AtomicU32,
}

/// Writes a bundled script where its program can run it (once per version of the script).
pub fn script_file(cache: &Path, name: &str, extension: &str, text: &str) -> AppResult<PathBuf> {
    let hash: String = Sha256::digest(text.as_bytes()).iter().take(6).map(|b| format!("{b:02x}")).collect();
    let path = cache.join(format!("{name}-{hash}.{extension}"));
    // Written again when it is not what it should be.
    if std::fs::read(&path).ok().as_deref() != Some(text.as_bytes()) {
        std::fs::create_dir_all(cache)?;
        let temp = cache.join(format!(".{name}-{hash}.tmp"));
        std::fs::write(&temp, text)?;
        crate::storage::atomic::replace(&temp, &path)?;
        clear_old_scripts(cache, name, extension, &path);
    }
    Ok(path)
}

/// Takes away the scripts of earlier versions. Another CreaCore may be starting one that is new.
fn clear_old_scripts(cache: &Path, name: &str, extension: &str, current: &Path) {
    for entry in std::fs::read_dir(cache).into_iter().flatten().flatten() {
        let (path, file) = (entry.path(), entry.file_name());
        let hash = file.to_str().and_then(|f| f.strip_prefix(name)?.strip_prefix('-')?.strip_suffix(extension)?.strip_suffix('.'));
        let ours = hash.is_some_and(|h| h.len() == 12 && h.bytes().all(|b| b.is_ascii_hexdigit()));
        let old = entry.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > Duration::from_secs(24 * 60 * 60));
        if ours && old && path != current {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn has_ended(child: &Arc<Mutex<Child>>) -> bool {
    !matches!(child.locked().try_wait(), Ok(None))
}

impl NodeHosts {
    pub fn start(&self, owner: &str, node: &Path, cache: &Path, cwd: Option<&Path>, events: Channel<HostEvent>) -> AppResult<u32> {
        if HOST_SCRIPT.len() < 100 {
            return Err(AppError::Internal("the Node.js extension host was not built (bun run build:node-host)".into()));
        }
        let script = script_file(cache, "vscode-node-host", "cjs", HOST_SCRIPT)?;
        let mut command = Command::new(node);
        command.arg(&script).env("VSCODE_CREACORE", "1").env("ELECTRON_RUN_AS_NODE", "1");
        self.run(owner, command, cwd, events)
    }

    /// Starts a program that takes a message per line, and answers with lines
    /// that start with `\u{1}`; its other lines are its log.
    pub fn run(&self, owner: &str, command: Command, cwd: Option<&Path>, events: Channel<HostEvent>) -> AppResult<u32> {
        self.spawn(owner, command, cwd, events, false)
    }

    /// As `run`, for a program that starts others (the command has its own group, see `run::own_group`).
    pub fn run_tree(&self, owner: &str, command: Command, cwd: Option<&Path>, events: Channel<HostEvent>) -> AppResult<u32> {
        self.spawn(owner, command, cwd, events, true)
    }

    fn spawn(&self, owner: &str, mut command: Command, cwd: Option<&Path>, events: Channel<HostEvent>, tree: bool) -> AppResult<u32> {
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        if let Some(dir) = cwd.filter(|d| d.is_dir()) {
            command.current_dir(dir);
        }
        hide_window(&mut command);
        let mut child = command.spawn().map_err(|e| AppError::Command(format!("cannot start {}: {e}", command.get_program().to_string_lossy())))?;
        let mut stdin = child.stdin.take().ok_or_else(|| AppError::Internal("no stdin".into()))?;
        let stdout = child.stdout.take().ok_or_else(|| AppError::Internal("no stdout".into()))?;
        let stderr = child.stderr.take().ok_or_else(|| AppError::Internal("no stderr".into()))?;
        let child = Arc::new(Mutex::new(child));

        let (input, messages) = mpsc::channel::<String>();
        // Ends, closing the host's input, once the host is taken off the list.
        std::thread::spawn(move || {
            for message in messages {
                if stdin.write_all(message.as_bytes()).and_then(|_| stdin.write_all(b"\n")).and_then(|_| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        let errors = events.clone();
        std::thread::spawn(move || {
            // Not `lines`: text that is not UTF-8 would end the reading, and then the host waits forever.
            let mut reader = BufReader::new(stderr);
            let mut line = Vec::new();
            while matches!(reader.read_until(b'\n', &mut line), Ok(n) if n > 0) {
                let _ = errors.send(HostEvent::Log { line: String::from_utf8_lossy(&line).trim_end().to_string(), error: true });
                line.clear();
            }
        });
        let waiter = child.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = Vec::new();
            loop {
                line.clear();
                match reader.read_until(b'\n', &mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let text = String::from_utf8_lossy(&line);
                let text = text.trim_end_matches(['\r', '\n']);
                let event = match text.strip_prefix('\u{1}') {
                    Some(data) => HostEvent::Message { data: data.to_string() },
                    None => HostEvent::Log { line: text.to_string(), error: false },
                };
                if events.send(event).is_err() {
                    // Nobody is listening any more.
                    let _ = waiter.locked().kill();
                    break;
                }
            }
            let code = loop {
                // Not in the `match`: it would hold the lock while it sleeps.
                let ended = waiter.locked().try_wait();
                match ended {
                    Ok(Some(status)) => break status.code(),
                    Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                    _ => break None,
                }
            };
            let _ = events.send(HostEvent::Exit { code });
        });

        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        self.hosts.locked().insert(id, Host { child, input, owner: owner.to_string(), tree });
        Ok(id)
    }

    pub fn send(&self, id: u32, message: &str) -> AppResult<()> {
        let hosts = self.hosts.locked();
        let host = hosts.get(&id).ok_or_else(|| AppError::InvalidArgument(format!("no extension host {id}")))?;
        host.input.send(message.to_string()).map_err(|_| AppError::Command("the extension host has stopped".into()))
    }

    /// Closes the host's input; it can go on writing.
    pub fn finish_input(&self, id: u32) {
        if let Some(host) = self.hosts.locked().get_mut(&id) {
            host.input = mpsc::channel().0;
        }
    }

    /// Closes the host's input so it stops its extensions, and ends it if it has not after a few seconds.
    pub fn stop(&self, id: u32) {
        let host = self.hosts.locked().remove(&id);
        if let Some(Host { child, input, tree, .. }) = host {
            drop(input);
            if tree {
                let mut child = child.locked();
                if matches!(child.try_wait(), Ok(None)) {
                    crate::assistant::run::kill_tree(&mut child);
                }
                return;
            }
            let stopping = self.stopping.clone();
            stopping.locked().push(child.clone());
            std::thread::spawn(move || {
                let started = Instant::now();
                while !has_ended(&child) {
                    if started.elapsed() > Duration::from_secs(4) {
                        let _ = child.locked().kill();
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                stopping.locked().retain(|c| !Arc::ptr_eq(c, &child));
            });
        }
    }

    /// Stops the hosts of a closed window.
    pub fn stop_window(&self, owner: &str) {
        let ids: Vec<u32> = self.hosts.locked().iter().filter(|(_, host)| host.owner == owner).map(|(id, _)| *id).collect();
        for id in ids {
            self.stop(id);
        }
    }

    /// For when the app closes: the threads that wait for hosts end with it, so
    /// this waits a moment itself, and ends the ones that hang.
    pub fn stop_all(&self) {
        let ids: Vec<u32> = self.hosts.locked().keys().copied().collect();
        for id in ids {
            self.stop(id);
        }
        let left = self.stopping.locked().clone();
        let began = Instant::now();
        while began.elapsed() < Duration::from_millis(1500) && !left.iter().all(has_ended) {
            std::thread::sleep(Duration::from_millis(20));
        }
        for child in left.iter().filter(|c| !has_ended(c)) {
            let _ = child.locked().kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As a host that hangs: it does not end when its input does.
    #[test]
    fn nothing_goes_on_after_the_app_closes() {
        let hosts = NodeHosts::default();
        let mut command = Command::new("ping");
        command.args([if cfg!(windows) { "-n" } else { "-c" }, "30", "127.0.0.1"]);
        let id = hosts.run("main", command, None, Channel::new(|_| Ok(()))).unwrap();
        let child = hosts.hosts.locked()[&id].child.clone();
        // Its window closes first, then the app.
        hosts.stop_window("main");
        assert!(!has_ended(&child));
        let began = Instant::now();
        hosts.stop_all();
        assert!(began.elapsed() < Duration::from_secs(3));
        let _ = child.locked().wait();
        assert!(began.elapsed() < Duration::from_secs(4));
    }

    #[test]
    fn keeps_one_script_of_each_kind() {
        let dir = tempfile::tempdir().unwrap();
        let path = |name: &str| dir.path().join(name);
        for name in ["host-0123456789ab.cjs", "host-other.cjs", "kernel-0123456789ab.py", "host-ba9876543210.cjs"] {
            std::fs::write(path(name), "old").unwrap();
            if name != "host-ba9876543210.cjs" {
                std::fs::File::options().write(true).open(path(name)).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(48 * 3600)).unwrap();
            }
        }
        let made = script_file(dir.path(), "host", "cjs", "new").unwrap();
        assert!(made.exists() && !path("host-0123456789ab.cjs").exists());
        for left in ["host-other.cjs", "kernel-0123456789ab.py", "host-ba9876543210.cjs"] {
            assert!(path(left).exists(), "{left}");
        }
    }

    #[test]
    fn reads_versions_and_checksums() {
        assert_eq!(major("v22.12.0"), 22);
        assert_eq!(compare_versions("v20.10.0", "v20.9.1"), std::cmp::Ordering::Greater);
        let sums = "abc123  node-v22.1.0-win-x64.zip\nDEF456  node-v22.1.0-linux-x64.tar.gz\n";
        assert_eq!(checksum_of(sums, "node-v22.1.0-linux-x64.tar.gz").as_deref(), Some("def456"));
        assert_eq!(checksum_of(sums, "node-v22.1.0-win-arm64.zip"), None);
        let (file, folder) = archive_name("v22.1.0").unwrap();
        assert!(file.starts_with(&folder) && file.contains("v22.1.0"));
    }

    #[test]
    fn finds_the_node_on_path_if_any() {
        // Only checks that searching does not fail; CI machines may have no Node.js.
        let found = find(Path::new("does-not-exist"));
        for runtime in found {
            assert!(runtime.version.starts_with('v'));
        }
    }
}

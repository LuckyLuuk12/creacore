//! Running the cells of a notebook with the Python of this computer
//! (docs/decisions/0058). The process and its messages work as those of the
//! extension host, see `crate::node`.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri::ipc::Channel;

use crate::error::{AppError, AppResult};
use crate::node::{script_file, version_line, HostEvent, NodeHosts};

const KERNEL: &str = include_str!("../resources/notebook-kernel.py");

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Python {
    pub path: String,
    /// E.g. `3.12.1`.
    pub version: String,
    /// The virtual environment it belongs to, by folder name.
    pub environment: Option<String>,
}

/// A Python of this computer, which runs to say its version.
fn check(path: &Path) -> Option<Python> {
    let version = version_line(path)?;
    let version = version.strip_prefix("Python ")?.to_string();
    version.starts_with("3.").then(|| Python { path: path.to_string_lossy().into_owned(), version, environment: None })
}

/// A virtual environment, by what it says about itself. Its Python does not run
/// for this: a folder from the internet can bring its own (docs/decisions/0051).
fn environment(folder: &Path, name: &str) -> Option<Python> {
    let path = in_environment(folder);
    let text = std::fs::read_to_string(folder.join("pyvenv.cfg")).ok()?;
    let version = text.lines().filter_map(|line| line.split_once('=')).find(|(key, _)| matches!(key.trim(), "version" | "version_info"))?.1;
    // `3.12.1.final.0`, as virtualenv writes it.
    let version = version.trim().split('.').take_while(|part| part.starts_with(|c: char| c.is_ascii_digit())).take(3).collect::<Vec<_>>().join(".");
    (path.is_file() && version.starts_with("3.")).then(|| Python { path: path.to_string_lossy().into_owned(), version, environment: Some(name.to_string()) })
}

fn in_environment(folder: &Path) -> PathBuf {
    if cfg!(windows) { folder.join("Scripts").join("python.exe") } else { folder.join("bin").join("python") }
}

/// The Pythons for a notebook in `folder`: virtual environments there and in
/// the folders above it first, then those of the computer. Called when a
/// notebook opens, so nothing from its folder runs.
pub fn find(folder: Option<&Path>) -> Vec<Python> {
    let mut out: Vec<Python> = vec![];
    for dir in folder.into_iter().flat_map(|f| f.ancestors().take(8)) {
        for name in [".venv", "venv", "env", ".env"] {
            out.extend(environment(&dir.join(name), name));
        }
    }
    let mut candidates: Vec<PathBuf> = vec![];
    for name in ["python3", "python"] {
        candidates.extend(which::which_all(name).into_iter().flatten());
    }
    #[cfg(windows)]
    for base in ["LOCALAPPDATA", "ProgramFiles"].iter().filter_map(std::env::var_os).map(PathBuf::from) {
        for dir in [base.join("Programs").join("Python"), base] {
            let Ok(entries) = std::fs::read_dir(dir) else { continue };
            candidates.extend(entries.flatten().filter(|e| e.file_name().to_string_lossy().starts_with("Python3")).map(|e| e.path().join("python.exe")));
        }
    }
    let mut seen = std::collections::HashSet::new();
    for path in candidates {
        let real = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
        if path.is_file() && seen.insert(real) {
            out.extend(check(&path));
        }
    }
    out
}

pub fn start(hosts: &NodeHosts, owner: &str, python: &Path, cache: &Path, cwd: Option<&Path>, events: Channel<HostEvent>) -> AppResult<u32> {
    if version_line(python).is_none_or(|v| !v.starts_with("Python 3.")) {
        return Err(AppError::InvalidArgument(format!("{} is not Python 3", python.display())));
    }
    let script = script_file(cache, "notebook-kernel", "py", KERNEL)?;
    let mut command = Command::new(python);
    command.arg("-u").arg(&script);
    command.env("PYTHONIOENCODING", "utf-8").env("PYTHONUTF8", "1");
    hosts.run(owner, command, cwd, events)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::process::Stdio;

    #[test]
    fn finds_environments_without_running_them() {
        let dir = tempfile::tempdir().unwrap();
        let make = |name: &str, settings: &str| {
            let python = in_environment(&dir.path().join(name));
            std::fs::create_dir_all(python.parent().unwrap()).unwrap();
            // No program: running it would give no version.
            std::fs::write(python, "x").unwrap();
            std::fs::write(dir.path().join(name).join("pyvenv.cfg"), settings).unwrap();
        };
        make(".venv", "home = C:\\Python312\ninclude-system-site-packages = false\nversion = 3.12.1\n");
        make("venv", "home = /usr/bin\nversion_info = 3.11.4.final.0\n");
        make("env", "version = 2.7.18\n");
        std::fs::create_dir_all(dir.path().join("notebooks")).unwrap();
        let found: Vec<_> = find(Some(&dir.path().join("notebooks"))).into_iter().filter(|p| Path::new(&p.path).starts_with(dir.path())).map(|p| (p.environment.unwrap(), p.version)).collect();
        assert_eq!(found, [(".venv".to_string(), "3.12.1".to_string()), ("venv".to_string(), "3.11.4".to_string())]);
    }

    /// Runs cells with the Python of this computer, when it has one.
    #[test]
    fn runs_cells() {
        let Some(python) = find(None).into_iter().next() else { return };
        let dir = tempfile::tempdir().unwrap();
        let script = script_file(dir.path(), "kernel", "py", KERNEL).unwrap();
        let mut child = Command::new(python.path).arg("-u").arg(script).current_dir(dir.path()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
        let mut input = child.stdin.take().unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut run = |id: u32, code: &str| -> Vec<serde_json::Value> {
            writeln!(input, "{}", serde_json::json!({ "kind": "run", "id": id, "code": code })).unwrap();
            let mut out = vec![];
            for line in lines.by_ref() {
                let message: serde_json::Value = serde_json::from_str(line.unwrap().trim_start_matches('\u{1}')).unwrap();
                let done = message["kind"] == "done";
                out.push(message);
                if done {
                    break;
                }
            }
            out
        };
        let kind = |messages: &[serde_json::Value], kind: &str| messages.iter().find(|m| m["kind"] == kind).cloned();

        let first = run(1, "x = 20\nprint('hé')\nx + 1");
        assert_eq!(kind(&first, "stream").unwrap()["text"], "hé\n");
        assert_eq!(kind(&first, "result").unwrap()["data"]["text/plain"], "21");
        let shown = run(2, "from IPython.display import HTML, display\ndisplay(HTML('<b>x</b>'))\nx;");
        assert_eq!(kind(&shown, "display").unwrap()["data"]["text/html"], "<b>x</b>");
        assert!(kind(&shown, "result").is_none());
        let failed = run(3, "def f():\n    return 1 / 0\nf()");
        let error = kind(&failed, "error").unwrap();
        assert_eq!(error["name"], "ZeroDivisionError");
        let trace = error["traceback"].to_string();
        assert!(trace.contains("return 1 / 0") && !trace.contains("notebook-kernel") && !trace.contains("run_code"), "{trace}");
        let command = run(4, "for i in range(1):\n    !echo hello");
        assert!(kind(&command, "stream").unwrap()["text"].as_str().unwrap().contains("hello"));
        let waited = run(5, "import asyncio\nawait asyncio.sleep(0, 5)");
        assert_eq!(kind(&waited, "result").unwrap()["data"]["text/plain"], "5");

        writeln!(input, "{}", serde_json::json!({ "kind": "run", "id": 6, "code": "import time\nprint('on')\ntime.sleep(30)" })).unwrap();
        let mut stopped = false;
        let started = std::time::Instant::now();
        for line in lines.by_ref() {
            let line = line.unwrap();
            if line.contains("\"stream\"") {
                writeln!(input, "{{\"kind\":\"interrupt\"}}").unwrap();
            }
            stopped |= line.contains("KeyboardInterrupt");
            if line.contains("\"done\"") {
                break;
            }
        }
        assert!(stopped && started.elapsed().as_secs() < 10);
        drop(input);
        assert!(child.wait().unwrap().success());
    }
}

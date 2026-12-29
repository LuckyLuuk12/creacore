//! Runs one command and gives back what it wrote. The page shows the exact
//! command and asks first; nothing here decides that.

use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::error::{AppError, AppResult};

/// Most of the output that is kept: its start and its end.
const MOST: usize = 100 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ran {
    pub code: Option<i32>,
    pub output: String,
    /// Stopped because it took too long, or by the person.
    pub stopped: bool,
}

pub fn hide_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// A process that `kill_tree` can end with everything it started.
pub fn own_group(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(not(unix))]
    let _ = command;
}

pub fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let system = std::env::var_os("SystemRoot").map(std::path::PathBuf::from).unwrap_or_else(|| "C:\\Windows".into());
        let mut command = Command::new(system.join("System32").join("taskkill.exe"));
        command.args(["/T", "/F", "/PID", &child.id().to_string()]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        hide_window(&mut command);
        let _ = command.status();
    }
    #[cfg(unix)]
    // SAFETY: a signal to the group `own_group` made for this child, which has not been waited for.
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    let _ = child.kill();
}

fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let system = std::env::var_os("SystemRoot").map(std::path::PathBuf::from).unwrap_or_else(|| "C:\\Windows".into());
        let mut shell = Command::new(system.join("System32").join("cmd.exe"));
        shell.raw_arg("/D /S /C ").raw_arg(format!("\"{command}\""));
        shell
    }
    #[cfg(not(windows))]
    {
        let mut shell = Command::new("/bin/sh");
        shell.arg("-c").arg(command);
        shell
    }
}

#[derive(Default)]
struct Kept {
    start: Vec<u8>,
    end: std::collections::VecDeque<u8>,
    left_out: usize,
}

impl Kept {
    fn add(&mut self, bytes: &[u8]) {
        let first = bytes.len().min((MOST / 2).saturating_sub(self.start.len()));
        self.start.extend_from_slice(&bytes[..first]);
        self.end.extend(&bytes[first..]);
        let over = self.end.len().saturating_sub(MOST / 2);
        self.end.drain(..over);
        self.left_out += over;
    }
    fn text(&self) -> String {
        let mut out = String::from_utf8_lossy(&self.start).into_owned();
        if self.left_out > 0 {
            out.push_str(&format!("\n[{} bytes left out]\n", self.left_out));
        }
        let end: Vec<u8> = self.end.iter().copied().collect();
        out.push_str(&String::from_utf8_lossy(&end));
        out
    }
}

pub fn run(command: &str, folder: &Path, seconds: u64, cancel: &AtomicBool) -> AppResult<Ran> {
    if command.trim().is_empty() || command.contains('\0') || (cfg!(windows) && command.contains(['\n', '\r'])) {
        return Err(AppError::InvalidArgument("this is not one command".into()));
    }
    if !folder.is_dir() {
        return Err(AppError::InvalidArgument("the folder does not exist".into()));
    }
    let mut shell = shell(command);
    shell.current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    hide_window(&mut shell);
    own_group(&mut shell);
    let mut child = shell.spawn().map_err(|e| AppError::Command(format!("the command could not start: {e}")))?;
    let kept = Arc::new(Mutex::new(Kept::default()));
    let mut open = vec![];
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [child.stdout.take().map(|p| Box::new(p) as _), child.stderr.take().map(|p| Box::new(p) as _)];
    for mut pipe in pipes.into_iter().flatten() {
        let kept = kept.clone();
        open.push(std::thread::spawn(move || {
            let mut buffer = [0u8; 8192];
            while let Ok(n @ 1..) = pipe.read(&mut buffer) {
                if let Ok(mut kept) = kept.lock() {
                    kept.add(&buffer[..n]);
                }
            }
        }));
    }
    let started = Instant::now();
    let mut stopped = false;
    let code = loop {
        if let Some(status) = child.try_wait()? {
            break status.code();
        }
        if cancel.load(Ordering::Relaxed) || started.elapsed() > Duration::from_secs(seconds.clamp(1, 3600)) {
            stopped = true;
            kill_tree(&mut child);
            break child.wait()?.code();
        }
        std::thread::sleep(Duration::from_millis(30));
    };
    // Something it left running can hold on to the output: what is there by now is enough.
    let ended = Instant::now();
    while open.iter().any(|t| !t.is_finished()) && ended.elapsed() < Duration::from_secs(2) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let output = kept.lock().map(|k| k.text()).unwrap_or_default();
    Ok(Ran { code, output, stopped })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_output_and_code() {
        let dir = tempfile::tempdir().unwrap();
        let ran = run("echo \"a b\" && exit 3", dir.path(), 20, &AtomicBool::new(false)).unwrap();
        assert_eq!(ran.code, Some(3));
        assert!(ran.output.contains("a b") && !ran.stopped, "{ran:?}");
    }

    #[test]
    fn stops_what_takes_too_long() {
        let dir = tempfile::tempdir().unwrap();
        let started = Instant::now();
        let slow = if cfg!(windows) { "ping -n 30 127.0.0.1" } else { "sleep 30" };
        assert!(run(slow, dir.path(), 1, &AtomicBool::new(false)).unwrap().stopped);
        assert!(started.elapsed() < Duration::from_secs(15));
    }

    #[test]
    fn keeps_the_start_and_the_end() {
        let mut kept = Kept::default();
        kept.add(b"first");
        kept.add(&vec![b'x'; MOST * 2]);
        kept.add(b"last");
        let text = kept.text();
        assert!(text.starts_with("first") && text.ends_with("last") && text.contains("left out") && text.len() < MOST + 100);
    }
}

//! Pseudo-terminal sessions for the Terminal panel.
//!
//! Each session runs a shell inside a PTY (ConPTY on Windows). Output is read
//! on a dedicated thread, decoded as UTF-8 without splitting multi-byte
//! characters across chunks, and streamed to the webview through a Tauri
//! channel. Input and resize requests arrive as commands.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::ipc::Channel;

use crate::error::{AppError, AppResult};

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TerminalEvent {
    Data { data: String },
    Exit { code: Option<u32> },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    pub id: u32,
    pub shell: String,
    pub cwd: String,
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    /// To the thread that types into the shell: a program that does not read
    /// its input must not hold up the app or the other terminals.
    input: mpsc::Sender<Vec<u8>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default, Clone)]
pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<u32, Session>>>,
    next_id: Arc<AtomicU32>,
}

impl TerminalManager {
    pub fn spawn(
        &self,
        shell: Option<String>,
        cwd: Option<String>,
        cols: u16,
        rows: u16,
        home: Option<PathBuf>,
        events: Channel<TerminalEvent>,
    ) -> AppResult<TerminalInfo> {
        let shell = shell
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(default_shell);
        let cwd = resolve_cwd(cwd.as_deref(), home.as_deref());

        let pty = native_pty_system();
        let pair = pty
            .openpty(PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 })
            .map_err(|e| AppError::Internal(format!("could not open a terminal: {e}")))?;

        let mut parts = split_command(&shell).into_iter();
        let program = parts.next().unwrap_or_else(|| "sh".into());
        let mut command = CommandBuilder::new(&program);
        for arg in parts {
            command.arg(arg);
        }
        command.cwd(&cwd);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        command.env("TERM_PROGRAM", "CreaCore");

        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| AppError::Internal(format!("could not start \"{program}\": {e}")))?;
        // The slave end must be closed in this process, otherwise reads never
        // see end-of-file when the shell exits.
        drop(pair.slave);

        let killer = child.clone_killer();
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| AppError::Internal(e.to_string()))?;
        let mut writer = pair
            .master
            .take_writer()
            .map_err(|e| AppError::Internal(e.to_string()))?;

        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (input, typed) = mpsc::channel::<Vec<u8>>();
        std::thread::Builder::new()
            .name(format!("terminal-{id}-input"))
            .spawn(move || {
                for data in typed {
                    if writer.write_all(&data).and_then(|_| writer.flush()).is_err() {
                        break;
                    }
                }
            })
            .map_err(|e| AppError::Internal(e.to_string()))?;
        self.sessions
            .lock()
            .map_err(|_| AppError::Internal("terminal state poisoned".into()))?
            .insert(id, Session { master: pair.master, input, killer });

        let sessions = self.sessions.clone();
        std::thread::Builder::new()
            .name(format!("terminal-{id}"))
            .spawn(move || {
                let mut buffer = [0u8; 8192];
                let mut pending: Vec<u8> = Vec::new();
                loop {
                    match reader.read(&mut buffer) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            pending.extend_from_slice(&buffer[..n]);
                            let text = take_utf8(&mut pending);
                            if !text.is_empty() && events.send(TerminalEvent::Data { data: text }).is_err() {
                                // Nobody is listening any more: the shell would run on unseen.
                                let _ = child.kill();
                                break;
                            }
                        }
                    }
                }
                let code = child.wait().ok().map(|status| status.exit_code());
                // Closed after the lock is released: closing a terminal can take a moment.
                let ended = sessions.lock().ok().and_then(|mut map| map.remove(&id));
                drop(ended);
                let _ = events.send(TerminalEvent::Exit { code });
            })
            .map_err(|e| AppError::Internal(e.to_string()))?;

        log::info!("terminal {id} started: {shell} in {}", cwd.display());
        Ok(TerminalInfo { id, shell, cwd: cwd.display().to_string() })
    }

    pub fn write(&self, id: u32, data: &str) -> AppResult<()> {
        let map = self.lock()?;
        let session = map.get(&id).ok_or_else(|| unknown(id))?;
        session.input.send(data.as_bytes().to_vec()).map_err(|_| unknown(id))
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> AppResult<()> {
        let map = self.lock()?;
        let session = map.get(&id).ok_or_else(|| unknown(id))?;
        session
            .master
            .resize(PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 })
            .map_err(|e| AppError::Internal(e.to_string()))
    }

    pub fn kill(&self, id: u32) -> AppResult<()> {
        let session = self.lock()?.remove(&id);
        if let Some(mut session) = session {
            let _ = session.killer.kill();
        }
        Ok(())
    }

    /// Ends every session (on application exit).
    pub fn kill_all(&self) {
        if let Ok(mut map) = self.sessions.lock() {
            for (_, mut session) in map.drain() {
                let _ = session.killer.kill();
            }
        }
    }

    fn lock(&self) -> AppResult<std::sync::MutexGuard<'_, HashMap<u32, Session>>> {
        self.sessions
            .lock()
            .map_err(|_| AppError::Internal("terminal state poisoned".into()))
    }
}

/// The program and arguments of a shell setting. Quotes keep spaces together,
/// and a path that exists as a whole needs none (`C:\Program Files\...`).
fn split_command(text: &str) -> Vec<String> {
    let text = text.trim();
    if Path::new(text).is_file() {
        return vec![text.to_string()];
    }
    let (mut parts, mut part, mut quote, mut started) = (Vec::new(), String::new(), None, false);
    for c in text.chars() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => part.push(c),
            None if c == '"' || c == '\'' => {
                quote = Some(c);
                started = true;
            }
            None if c.is_whitespace() => {
                if started || !part.is_empty() {
                    parts.push(std::mem::take(&mut part));
                }
                started = false;
            }
            None => part.push(c),
        }
    }
    if started || !part.is_empty() {
        parts.push(part);
    }
    parts
}

fn unknown(id: u32) -> AppError {
    AppError::InvalidArgument(format!("terminal {id} is not running"))
}

/// Uses `requested` if it is an existing directory, else the home directory.
fn resolve_cwd(requested: Option<&str>, home: Option<&Path>) -> PathBuf {
    if let Some(path) = requested.map(PathBuf::from) {
        if path.is_dir() {
            return path;
        }
    }
    home.map(Path::to_path_buf)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."))
}

/// The platform's preferred interactive shell.
pub fn default_shell() -> String {
    if cfg!(windows) {
        if find_in_path("pwsh.exe").is_some() {
            "pwsh.exe -NoLogo".into()
        } else {
            "powershell.exe -NoLogo".into()
        }
    } else {
        std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/bash".into())
    }
}

fn find_in_path(program: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|dir| dir.join(program)).find(|p| p.is_file())
}

/// Removes and returns the longest valid UTF-8 prefix of `pending`. An
/// incomplete character at the end stays for the next chunk; invalid bytes
/// are replaced so the stream never stalls.
fn take_utf8(pending: &mut Vec<u8>) -> String {
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(text) => {
                out.push_str(text);
                pending.clear();
                return out;
            }
            Err(error) => {
                let valid = error.valid_up_to();
                out.push_str(std::str::from_utf8(&pending[..valid]).unwrap_or_default());
                match error.error_len() {
                    // Incomplete sequence at the end: keep it.
                    None => {
                        pending.drain(..valid);
                        return out;
                    }
                    Some(len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..valid + len);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{split_command, take_utf8};

    #[test]
    fn splits_shells_with_spaces() {
        assert_eq!(split_command("pwsh.exe -NoLogo"), ["pwsh.exe", "-NoLogo"]);
        assert_eq!(split_command(r#""C:\No Such\bash.exe" --login -c "a b""#), [r"C:\No Such\bash.exe", "--login", "-c", "a b"]);
        let dir = tempfile::tempdir().unwrap();
        let shell = dir.path().join("my shell");
        std::fs::write(&shell, "").unwrap();
        assert_eq!(split_command(&shell.display().to_string()), [shell.display().to_string()]);
    }

    #[test]
    fn keeps_split_characters_for_the_next_chunk() {
        let bytes = "héllo".as_bytes();
        let mut pending = bytes[..2].to_vec(); // "h" + first byte of "é"
        assert_eq!(take_utf8(&mut pending), "h");
        assert_eq!(pending.len(), 1);
        pending.extend_from_slice(&bytes[2..]);
        assert_eq!(take_utf8(&mut pending), "éllo");
        assert!(pending.is_empty());
    }

    #[test]
    fn replaces_invalid_bytes() {
        let mut pending = vec![b'a', 0xff, b'b'];
        assert_eq!(take_utf8(&mut pending), "a\u{FFFD}b");
    }
}

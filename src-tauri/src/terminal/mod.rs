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
use std::sync::{Arc, Mutex};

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
    writer: Box<dyn Write + Send>,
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

        let mut parts = shell.split_whitespace();
        let program = parts.next().unwrap_or("sh").to_string();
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
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| AppError::Internal(e.to_string()))?;

        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        self.sessions
            .lock()
            .map_err(|_| AppError::Internal("terminal state poisoned".into()))?
            .insert(id, Session { master: pair.master, writer, killer });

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
                                break;
                            }
                        }
                    }
                }
                let code = child.wait().ok().map(|status| status.exit_code());
                if let Ok(mut map) = sessions.lock() {
                    map.remove(&id);
                }
                let _ = events.send(TerminalEvent::Exit { code });
            })
            .map_err(|e| AppError::Internal(e.to_string()))?;

        log::info!("terminal {id} started: {shell} in {}", cwd.display());
        Ok(TerminalInfo { id, shell, cwd: cwd.display().to_string() })
    }

    pub fn write(&self, id: u32, data: &str) -> AppResult<()> {
        let mut map = self.lock()?;
        let session = map.get_mut(&id).ok_or_else(|| unknown(id))?;
        session.writer.write_all(data.as_bytes())?;
        session.writer.flush()?;
        Ok(())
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
        if let Some(mut session) = self.lock()?.remove(&id) {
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
    use super::take_utf8;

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

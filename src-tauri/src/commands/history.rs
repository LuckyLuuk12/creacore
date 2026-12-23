//! Undo history kept between sessions: one binary blob per file and editor
//! (`<state dir>/history/<key>.bin`). The webview decides what goes in a
//! blob; Rust only stores it. Old blobs are pruned at startup.

use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use tauri::ipc::{InvokeBody, Request, Response};

use crate::error::{AppError, AppResult};
use crate::storage::atomic::write_atomic;

/// Largest blob accepted (images keep their undo steps as PNG patches).
const MAX_BLOB: usize = 128 * 1024 * 1024;

fn dir(app: &tauri::AppHandle) -> PathBuf {
    crate::commands::app::state_dir(app).join("history")
}

fn blob_path(app: &tauri::AppHandle, key: &str) -> AppResult<PathBuf> {
    let valid = !key.is_empty() && key.len() <= 80 && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !valid {
        return Err(AppError::InvalidArgument(format!("invalid history key {key:?}")));
    }
    Ok(dir(app).join(format!("{key}.bin")))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| AppError::Internal(e.to_string()))?
}

/// The stored blob, or an empty body when there is none.
#[tauri::command]
pub async fn history_read(app: tauri::AppHandle, key: String) -> AppResult<Response> {
    let path = blob_path(&app, &key)?;
    blocking(move || match std::fs::read(&path) {
        Ok(bytes) => Ok(Response::new(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Response::new(Vec::new())),
        Err(e) => Err(e.into()),
    })
    .await
}

/// Body: the blob. Header `x-key`: its key.
#[tauri::command]
pub async fn history_write(app: tauri::AppHandle, request: Request<'_>) -> AppResult<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::InvalidArgument("expected history bytes".into()));
    };
    if bytes.len() > MAX_BLOB {
        return Err(AppError::InvalidArgument(format!("history blob exceeds {MAX_BLOB} bytes")));
    }
    let key = request.headers().get("x-key").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let path = blob_path(&app, &key)?;
    let bytes = bytes.clone();
    blocking(move || {
        std::fs::create_dir_all(path.parent().expect("history dir"))?;
        write_atomic(&path, &bytes)?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn history_delete(app: tauri::AppHandle, key: String) -> AppResult<()> {
    let path = blob_path(&app, &key)?;
    blocking(move || match std::fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    })
    .await
}

/// Deletes blobs not written for `max_age_days`.
#[tauri::command]
pub async fn history_prune(app: tauri::AppHandle, max_age_days: u64) -> AppResult<u32> {
    let dir = dir(&app);
    blocking(move || {
        let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(0) };
        let limit = Duration::from_secs(max_age_days.saturating_mul(24 * 3600));
        let mut removed = 0;
        for entry in entries.flatten() {
            let old = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|m| SystemTime::now().duration_since(m).ok())
                .is_some_and(|age| age > limit);
            if old && std::fs::remove_file(entry.path()).is_ok() {
                removed += 1;
            }
        }
        Ok(removed)
    })
    .await
}

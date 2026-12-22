//! Text file access for editors. Paths come from the user (open/save
//! dialogs or documents they opened), so access is not limited to a scope.

use std::path::PathBuf;

use serde::Serialize;
use tauri::Manager;

use crate::error::{AppError, AppResult};
use crate::storage::atomic::write_atomic;

const MAX_TEXT_FILE: u64 = 32 * 1024 * 1024;

#[tauri::command]
pub async fn file_read_text(path: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path);
        let size = crate::project::archive::size_of(&path)?;
        if size > MAX_TEXT_FILE {
            return Err(AppError::InvalidArgument(format!("file is too large to open as text ({size} bytes)")));
        }
        let bytes = crate::project::archive::read_path(&path)?;
        String::from_utf8(bytes).map_err(|_| AppError::InvalidArgument("file is not UTF-8 text".into()))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn file_write_text(path: String, contents: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path);
        if path.is_dir() {
            return Err(AppError::InvalidArgument("path is a folder".into()));
        }
        write_atomic(&path, contents.as_bytes()).map_err(AppError::from)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownPaths {
    home: Option<String>,
    documents: Option<String>,
}

#[tauri::command]
pub fn known_paths(app: tauri::AppHandle) -> KnownPaths {
    let p = app.path();
    let s = |r: tauri::Result<PathBuf>| r.ok().map(|p| p.display().to_string());
    KnownPaths { home: s(p.home_dir()), documents: s(p.document_dir()) }
}

const MAX_BINARY_FILE: u64 = 512 * 1024 * 1024;

/// Writes raw bytes to a file (edited PDFs). Body: the bytes. Header
/// `x-path`: the URI-encoded target path.
#[tauri::command]
pub async fn file_write_bytes(request: tauri::ipc::Request<'_>) -> AppResult<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::InvalidArgument("expected file bytes".into()));
    };
    let header = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::InvalidArgument("missing path".into()))?;
    let path = PathBuf::from(crate::commands::images::percent_decode(header)?);
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if path.is_dir() {
            return Err(AppError::InvalidArgument("path is a folder".into()));
        }
        write_atomic(&path, &bytes).map_err(AppError::from)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Writes part of a file at a position (recordings, which grow while they are
/// made). Body: the bytes. Headers: `x-path` (URI-encoded), `x-position`, and
/// `x-create: 1` for the first call, which makes the file and refuses one
/// that has contents already.
#[tauri::command]
pub async fn file_write_part(request: tauri::ipc::Request<'_>) -> AppResult<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::InvalidArgument("expected file bytes".into()));
    };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
    let path = PathBuf::from(crate::commands::images::percent_decode(header("x-path").ok_or_else(|| AppError::InvalidArgument("missing path".into()))?)?);
    let position: u64 = header("x-position").and_then(|v| v.parse().ok()).ok_or_else(|| AppError::InvalidArgument("missing position".into()))?;
    let create = header("x-create") == Some("1");
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || write_part(&path, position, &bytes, create)).await.map_err(|e| AppError::Internal(e.to_string()))?
}

fn write_part(path: &std::path::Path, position: u64, bytes: &[u8], create: bool) -> AppResult<()> {
    use std::io::{Seek, SeekFrom, Write};
    if create && std::fs::metadata(path).is_ok_and(|m| m.is_dir() || m.len() > 0) {
        return Err(AppError::InvalidArgument(format!("{} already exists", path.display())));
    }
    let mut file = std::fs::OpenOptions::new().write(true).create(create).truncate(false).open(path)?;
    file.seek(SeekFrom::Start(position))?;
    file.write_all(bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::write_part;

    #[test]
    fn writes_in_parts_and_never_over_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp4");
        assert!(write_part(&path, 0, b"x", false).is_err());
        write_part(&path, 0, b"", true).unwrap();
        write_part(&path, 4, b"data", false).unwrap();
        write_part(&path, 0, b"head", false).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"headdata");
        assert!(write_part(&path, 0, b"", true).is_err());
    }
}

/// Raw bytes of a file (also inside a browsed archive), sent as a binary body.
#[tauri::command]
pub async fn file_read_bytes(path: String) -> AppResult<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path);
        let size = crate::project::archive::size_of(&path)?;
        if size > MAX_BINARY_FILE {
            return Err(AppError::InvalidArgument(format!("file is too large to open ({size} bytes)")));
        }
        Ok(tauri::ipc::Response::new(crate::project::archive::read_path(&path)?))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// The first bytes of a file (at most 64 KiB), to tell file types apart by
/// their content without reading a large file whole.
#[tauri::command]
pub async fn file_read_head(path: String, length: usize) -> AppResult<tauri::ipc::Response> {
    use std::io::Read;
    let length = length.min(64 * 1024);
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path);
        let mut bytes = Vec::with_capacity(length);
        match std::fs::File::open(&path) {
            Ok(file) => {
                file.take(length as u64).read_to_end(&mut bytes)?;
            }
            // A file inside a browsed archive.
            Err(_) => {
                let size = crate::project::archive::size_of(&path)?;
                if size > MAX_BINARY_FILE {
                    return Err(AppError::InvalidArgument(format!("file is too large to open ({size} bytes)")));
                }
                bytes = crate::project::archive::read_path(&path)?;
                bytes.truncate(length);
            }
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Opens a file with the program the system associates with it. Paths come
/// from the user's project, so no opener scope applies.
#[tauri::command]
pub fn open_in_default_app(path: String) -> AppResult<()> {
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| AppError::Command(e.to_string()))
}

//! Text file access for editors. Paths come from the user (open/save
//! dialogs or documents they opened), so access is not limited to a scope.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::Manager;

use crate::error::{AppError, AppResult, AtPath};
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

/// Also into a zip file that is browsed as a folder.
pub(super) fn write_file(path: &Path, bytes: &[u8]) -> AppResult<()> {
    use crate::project::archive;
    match archive::inside(path) {
        Some((file, inner)) => archive::change(&file, &[archive::Change::Bytes(inner, bytes.to_vec())]),
        None => write_atomic(path, bytes).at(path),
    }
}

#[tauri::command]
pub async fn file_write_text(path: String, contents: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path);
        if path.is_dir() {
            return Err(AppError::InvalidArgument("path is a folder".into()));
        }
        write_file(&path, contents.as_bytes())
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
        write_file(&path, &bytes)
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
    use super::{patch, read_part, write_part, Patch};

    #[test]
    fn reads_and_changes_parts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.bin");
        std::fs::write(&path, b"0123456789").unwrap();
        assert_eq!(read_part(&path, 3, 4).unwrap(), b"3456");
        assert_eq!(read_part(&path, 8, 4).unwrap(), b"89");
        assert!(read_part(&path, 80, 4).unwrap().is_empty());
        patch(&path, &[Patch { position: 0, bytes: b"ab".to_vec() }, Patch { position: 9, bytes: b"z".to_vec() }]).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"ab2345678z");
        assert!(patch(&path, &[Patch { position: 9, bytes: b"zz".to_vec() }]).is_err());
        assert!(patch(&path, &[Patch { position: u64::MAX, bytes: b"zz".to_vec() }]).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"ab2345678z");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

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

/// A part of a file (at most 4 MiB), for views of files that are too large to
/// read whole. Past the end there is nothing.
#[tauri::command]
pub async fn file_read_part(path: String, position: u64, length: usize) -> AppResult<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || Ok(tauri::ipc::Response::new(read_part(&PathBuf::from(path), position, length)?)))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

fn read_part(path: &Path, position: u64, length: usize) -> AppResult<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    let length = length.min(4 * 1024 * 1024);
    let mut bytes = Vec::with_capacity(length);
    match std::fs::File::open(path) {
        Ok(mut file) => {
            file.seek(SeekFrom::Start(position))?;
            file.take(length as u64).read_to_end(&mut bytes)?;
        }
        // A file inside a browsed archive.
        Err(_) => {
            let size = crate::project::archive::size_of(path)?;
            if size > MAX_BINARY_FILE {
                return Err(AppError::InvalidArgument(format!("file is too large to open ({size} bytes)")));
            }
            let all = crate::project::archive::read_path(path)?;
            let from = usize::try_from(position).unwrap_or(usize::MAX).min(all.len());
            bytes.extend_from_slice(&all[from..from.saturating_add(length).min(all.len())]);
        }
    }
    Ok(bytes)
}

/// Bytes to write over those at a place in a file.
#[derive(serde::Deserialize)]
pub struct Patch {
    position: u64,
    bytes: Vec<u8>,
}

/// Changes bytes of a file without its size changing. A copy is changed,
/// which then takes the place of the file, so it is never half changed.
#[tauri::command]
pub async fn file_patch(path: String, patches: Vec<Patch>) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || patch(&PathBuf::from(path), &patches))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

fn patch(path: &Path, patches: &[Patch]) -> AppResult<()> {
    use std::io::{Seek, SeekFrom, Write};
    if crate::project::archive::inside(path).is_some() {
        let mut bytes = crate::project::archive::read_path(path)?;
        for p in patches {
            let from = usize::try_from(p.position).unwrap_or(usize::MAX);
            let place = bytes.get_mut(from..from.saturating_add(p.bytes.len())).ok_or_else(|| AppError::InvalidArgument("the file is shorter than it was".into()))?;
            place.copy_from_slice(&p.bytes);
        }
        return write_file(path, &bytes);
    }
    let size = std::fs::metadata(path)?.len();
    if patches.iter().any(|p| p.position.checked_add(p.bytes.len() as u64).is_none_or(|end| end > size)) {
        return Err(AppError::InvalidArgument("the file is shorter than it was".into()));
    }
    crate::storage::atomic::replace_with(path, |copy| {
        std::fs::copy(path, copy)?;
        let mut file = std::fs::OpenOptions::new().write(true).open(copy)?;
        for p in patches {
            file.seek(SeekFrom::Start(p.position))?;
            file.write_all(&p.bytes)?;
        }
        file.sync_all()
    })?;
    Ok(())
}

/// Opens a file with the program the system associates with it. Paths come
/// from the user's project, so no opener scope applies.
#[tauri::command]
pub fn open_in_default_app(path: String) -> AppResult<()> {
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| AppError::Command(e.to_string()))
}

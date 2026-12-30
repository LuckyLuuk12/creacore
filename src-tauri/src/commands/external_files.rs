//! Dropped and pasted files from outside the app (docs/decisions/0028).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};

use crate::commands::images::percent_decode;
use crate::error::{AppError, AppResult, AtPath};
use crate::external_files::DropBridge;
use crate::project;

/// Hooks the calling webview so drops can ask for their paths. False when the
/// platform has no such bridge (the page then uses what the drop itself offers).
#[tauri::command]
pub fn drop_bridge_enable(webview: tauri::Webview, bridge: State<'_, DropBridge>) -> AppResult<bool> {
    bridge.enable(&webview).map_err(AppError::Internal)
}

#[tauri::command]
pub async fn clipboard_file_paths(app: AppHandle) -> AppResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || app.state::<DropBridge>().clipboard_paths())
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

#[tauri::command]
pub async fn clipboard_set_file_paths(app: AppHandle, paths: Vec<String>) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || app.state::<DropBridge>().set_clipboard_paths(&paths))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
        .map_err(AppError::Internal)
}

#[tauri::command]
pub async fn clipboard_set_text(app: AppHandle, text: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || app.state::<DropBridge>().set_clipboard_text(&text))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
        .map_err(AppError::Internal)
}

/// Writes dropped file contents when the webview gave no path. Body: the
/// bytes. Headers: `x-name` (file name) and optionally `x-folder` (the folder
/// to copy into); without a folder the file goes to a fresh folder in the
/// app's cache. Never overwrites: a taken name gets a "copy" variant.
/// Returns the path written.
#[tauri::command]
pub async fn fs_import_bytes(app: AppHandle, request: Request<'_>) -> AppResult<String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::InvalidArgument("expected file bytes".into()));
    };
    let header = |name: &str| -> AppResult<Option<String>> {
        request.headers().get(name).and_then(|v| v.to_str().ok()).map(percent_decode).transpose()
    };
    let name = header("x-name")?.ok_or_else(|| AppError::InvalidArgument("missing file name".into()))?;
    let name = safe_name(&name)?;
    let folder = match header("x-folder")? {
        Some(folder) => PathBuf::from(folder),
        None => {
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or_default();
            app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?.join("dropped").join(stamp.to_string())
        }
    };
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || -> AppResult<String> {
        std::fs::create_dir_all(&folder).at(&folder)?;
        let wanted = folder.join(name);
        // The next name when another program takes this one first.
        let (target, mut file) = loop {
            let target = project::unique_path(&wanted);
            match std::fs::File::create_new(&target) {
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                made => break (target.clone(), made.at(&target)?),
            }
        };
        if let Err(error) = file.write_all(&bytes) {
            drop(file);
            let _ = std::fs::remove_file(&target);
            return Err(error).at(&target);
        }
        Ok(target.display().to_string())
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// A plain file name: no folders, nothing that leaves the target folder.
fn safe_name(name: &str) -> AppResult<String> {
    let base = Path::new(name).file_name().and_then(|n| n.to_str()).unwrap_or_default();
    // On Windows `name:part` writes a hidden stream of the file `name`.
    if base.is_empty() || base == "." || base == ".." || (cfg!(windows) && base.contains(':')) {
        return Err(AppError::InvalidArgument(format!("not a file name: {name}")));
    }
    Ok(base.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_file_name() {
        assert_eq!(safe_name("photo.png").unwrap(), "photo.png");
        assert_eq!(safe_name("../../etc/passwd").unwrap(), "passwd");
        assert!(safe_name("..").is_err());
        assert!(safe_name("").is_err());
        assert_eq!(safe_name("notes.txt:hidden").is_err(), cfg!(windows));
    }
}

//! The File > Open dialog; see `crate::open_dialog`.

use crate::error::{AppError, AppResult};
use crate::open_dialog::Picked;

/// Picks a file or a folder. Windows only: elsewhere the webview uses the
/// dialog plugin, so this answers "not supported".
#[tauri::command]
pub async fn pick_file_or_folder(window: tauri::WebviewWindow, title: String) -> AppResult<Option<Picked>> {
    #[cfg(windows)]
    {
        let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        tauri::async_runtime::spawn_blocking(move || crate::open_dialog::pick(owner, &title))
            .await
            .map_err(|e| AppError::Internal(e.to_string()))
    }
    #[cfg(not(windows))]
    {
        let _ = (window, title);
        Err(AppError::InvalidArgument("not supported on this system".into()))
    }
}

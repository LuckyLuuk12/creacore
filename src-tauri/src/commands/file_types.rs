//! File types and launch files; see `crate::file_types`.

use std::sync::Mutex;

use tauri::{State, WebviewWindow};

use crate::file_types::{self, FileType};

/// Files the app was started with, handed once to the main window.
#[derive(Default)]
pub struct LaunchPaths(pub Mutex<Vec<String>>);

/// Event to the main window when a second launch passes files.
#[cfg_attr(mobile, allow(dead_code))]
pub const OPEN_PATHS_EVENT: &str = "creacore://open-paths";

#[tauri::command]
pub fn launch_paths(window: WebviewWindow, paths: State<'_, LaunchPaths>) -> Vec<String> {
    if window.label() != "main" {
        return Vec::new();
    }
    std::mem::take(&mut *paths.0.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Registers CreaCore with Windows for `types`. Development builds register
/// only when asked (`force`), so a debug executable never ends up as the
/// app Explorer opens files with. Returns whether anything changed.
#[tauri::command]
pub async fn file_types_register(types: Vec<FileType>, force: bool) -> Result<bool, String> {
    if cfg!(debug_assertions) && !force {
        return Ok(false);
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || file_types::register(&exe, &types)).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn file_types_unregister() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(file_types::unregister).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

/// Opens Settings > Default apps on CreaCore's page.
#[tauri::command]
pub fn file_types_open_settings() -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("ms-settings:defaultapps?registeredAppUser={}", file_types::APP_NAME))
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    Err("Default apps are chosen in the system settings".into())
}

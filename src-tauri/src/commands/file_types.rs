//! File types and launch files; see `crate::file_types`.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::error::{AppError, AppResult};
use crate::file_types::{self, FileType, Opener};
use crate::util::Locked;

/// Files the app was started with, and those of later starts, each handed once to the main window.
#[derive(Default)]
pub struct LaunchPaths(pub Mutex<Vec<String>>);

/// Tells the main window that a second launch left files in `LaunchPaths`.
#[cfg_attr(mobile, allow(dead_code))]
pub const OPEN_PATHS_EVENT: &str = "creacore://open-paths";

#[tauri::command]
pub fn launch_paths(window: WebviewWindow, paths: State<'_, LaunchPaths>) -> Vec<String> {
    if window.label() != "main" {
        return Vec::new();
    }
    std::mem::take(&mut *paths.0.locked())
}

/// Whether `types` are registered already, so that their icons need not be read.
#[tauri::command]
pub async fn file_types_current(types: Vec<FileType>, force: bool) -> AppResult<bool> {
    if cfg!(debug_assertions) && !force {
        return Ok(true);
    }
    let exe = std::env::current_exe()?;
    tauri::async_runtime::spawn_blocking(move || file_types::is_current(&exe, &types)).await.map_err(|e| AppError::Internal(e.to_string()))
}

/// Registers CreaCore with Windows for `types`, with the SVGs of their icons
/// by name. Development builds register
/// only when asked (`force`), so a debug executable never ends up as the
/// app Explorer opens files with. Returns whether anything changed.
#[tauri::command]
pub async fn file_types_register(app: AppHandle, types: Vec<FileType>, icons: HashMap<String, String>, force: bool) -> AppResult<bool> {
    if cfg!(debug_assertions) && !force {
        return Ok(false);
    }
    let exe = std::env::current_exe()?;
    let dir = app.path().app_local_data_dir().map_err(|e| AppError::Internal(e.to_string()))?.join(file_types::ICONS_FOLDER);
    tauri::async_runtime::spawn_blocking(move || file_types::register(&exe, &types, &dir, &icons)).await.map_err(|e| AppError::Internal(e.to_string()))?.map_err(AppError::from)
}

#[tauri::command]
pub async fn file_types_unregister() -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(file_types::unregister).await.map_err(|e| AppError::Internal(e.to_string()))?.map_err(AppError::from)
}

/// What opens each extension, to tell whose icon Explorer shows.
#[tauri::command]
pub async fn file_icons_openers(exts: Vec<String>) -> AppResult<Vec<Opener>> {
    tauri::async_runtime::spawn_blocking(move || file_types::openers(&exts)).await.map_err(|e| AppError::Internal(e.to_string()))
}

/// Shows icons the user chose for `types` also where another app opens them.
/// None brings the icons of those apps back. Development builds share the
/// registry with the installed app, so they only do it when asked.
#[tauri::command]
pub async fn file_icons_apply(app: AppHandle, types: Vec<FileType>, icons: HashMap<String, String>, force: bool) -> AppResult<bool> {
    if cfg!(debug_assertions) && !force {
        return Ok(false);
    }
    let dir = app.path().app_local_data_dir().map_err(|e| AppError::Internal(e.to_string()))?.join(file_types::CHOSEN_FOLDER);
    tauri::async_runtime::spawn_blocking(move || file_types::apply_icons(&types, &dir, &icons)).await.map_err(|e| AppError::Internal(e.to_string()))?.map_err(AppError::from)
}

/// Opens Settings > Default apps on CreaCore's page.
#[tauri::command]
pub fn file_types_open_settings() -> AppResult<()> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("ms-settings:defaultapps?registeredAppUser={}", file_types::APP_NAME))
            .spawn()
            .map(|_| ())
            .map_err(AppError::from)
    }
    #[cfg(not(windows))]
    Err(AppError::Command("Default apps are chosen in the system settings".into()))
}

//! Standard folders and drives for the file explorer.

use tauri::AppHandle;

use crate::places::{self, Places};

#[tauri::command]
pub async fn fs_places(app: AppHandle) -> Places {
    tauri::async_runtime::spawn_blocking(move || places::places(&app)).await.unwrap_or(Places { places: Vec::new(), drives: Vec::new() })
}

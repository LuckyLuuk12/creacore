use crate::error::{AppError, AppResult};
use crate::AppState;

// Filesystem access happens on the blocking thread pool so that slow disks
// never stall the IPC/main thread.

#[tauri::command]
pub async fn state_read(
    state: tauri::State<'_, AppState>,
    key: String,
) -> AppResult<Option<String>> {
    let store = state.store.clone();
    tauri::async_runtime::spawn_blocking(move || store.read(&key))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn state_write(
    state: tauri::State<'_, AppState>,
    key: String,
    contents: String,
) -> AppResult<()> {
    let store = state.store.clone();
    tauri::async_runtime::spawn_blocking(move || store.write(&key, &contents))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn state_delete(state: tauri::State<'_, AppState>, key: String) -> AppResult<()> {
    let store = state.store.clone();
    tauri::async_runtime::spawn_blocking(move || store.delete(&key))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

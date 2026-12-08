use tauri::Manager;

use crate::discord::{DiscordPresence, Presence, PresenceStatus};
use crate::error::{AppError, AppResult};

/// Shows (or with `presence: null` clears) the Discord activity. The pipe
/// is blocking I/O, so it runs off the async runtime.
#[tauri::command]
pub async fn discord_update(app: tauri::AppHandle, client_id: String, presence: Option<Presence>) -> AppResult<PresenceStatus> {
    tauri::async_runtime::spawn_blocking(move || app.state::<DiscordPresence>().update(&client_id, presence))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

/// Clears the activity and closes the connection to Discord.
#[tauri::command]
pub async fn discord_disconnect(app: tauri::AppHandle) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || app.state::<DiscordPresence>().disconnect())
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

/// True when the build carries a Discord application id.
#[tauri::command]
pub fn discord_built_in_id() -> bool {
    crate::discord::BUILT_IN_CLIENT_ID.is_some_and(|id| !id.trim().is_empty())
}

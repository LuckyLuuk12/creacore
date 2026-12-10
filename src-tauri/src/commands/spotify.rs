//! Spotify; see `crate::spotify`. Every command runs off the main thread.

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, AppResult};
use crate::spotify::{self, Spotify, SpotifyAccount};

async fn blocking<T: Send + 'static>(job: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(job).await.map_err(|e| AppError::Internal(e.to_string()))?
}

/// The redirect URI to register in the Spotify app, and the built-in client ID, if any.
#[tauri::command]
pub fn spotify_info() -> Value {
    json!({ "redirectUri": spotify::redirect_uri(), "builtInClientId": spotify::built_in_client_id() })
}

#[tauri::command]
pub async fn spotify_sign_in(app: AppHandle, client_id: Option<String>) -> AppResult<SpotifyAccount> {
    let client_id = client_id.filter(|c| !c.trim().is_empty()).or_else(|| spotify::built_in_client_id().map(str::to_string)).ok_or_else(|| AppError::InvalidArgument("no Spotify client ID: set one in Settings".into()))?;
    blocking(move || {
        let state = app.state::<Spotify>();
        state.sign_in(&client_id, |url| app.opener().open_url(url, None::<&str>).map_err(|e| AppError::Command(format!("cannot open the browser: {e}"))))
    })
    .await
}

#[tauri::command]
pub fn spotify_cancel_sign_in(state: State<'_, Spotify>) {
    state.cancel_sign_in();
}

#[tauri::command]
pub async fn spotify_sign_out(app: AppHandle, account: String) -> AppResult<()> {
    blocking(move || app.state::<Spotify>().sign_out(&account)).await
}

/// Reads from the Web API (playlists, their items, artists, ...). Answers `{status, body}`.
#[tauri::command]
pub async fn spotify_get(app: AppHandle, account: String, path: String) -> AppResult<Value> {
    spotify::check_read_path(&path)?;
    blocking(move || {
        let (status, body) = app.state::<Spotify>().request(&account, "GET", &path, None)?;
        Ok(json!({ "status": status, "body": body }))
    })
    .await
}

/// Moves a range of a playlist's items (the only way playlists are reordered). Returns the new snapshot ID.
#[tauri::command]
pub async fn spotify_move(app: AppHandle, account: String, playlist: String, start: u32, before: u32, length: u32, snapshot: Option<String>) -> AppResult<String> {
    blocking(move || app.state::<Spotify>().move_items(&account, &playlist, start, before, length, snapshot.as_deref())).await
}

/// Adds items to a playlist (to put back songs that went missing). Returns the new snapshot ID.
#[tauri::command]
pub async fn spotify_add(app: AppHandle, account: String, playlist: String, uris: Vec<String>, position: Option<u32>) -> AppResult<String> {
    blocking(move || app.state::<Spotify>().add_items(&account, &playlist, &uris, position)).await
}

/// Plays a playlist on the user's active Spotify device (Premium), from one of its items, in the playlist's order.
#[tauri::command]
pub async fn spotify_play(app: AppHandle, account: String, playlist: String, position: Option<u32>, device: Option<String>) -> AppResult<Value> {
    spotify::check_id(&playlist)?;
    if let Some(d) = &device {
        spotify::check_id(d).or_else(|_| if d.chars().all(|c| c.is_ascii_hexdigit()) { Ok(()) } else { Err(AppError::InvalidArgument("bad device".into())) })?;
    }
    blocking(move || {
        let state = app.state::<Spotify>();
        let device_query = device.map(|d| format!("?device_id={d}")).unwrap_or_default();
        // Spotify's own shuffle would hide the order made here.
        let _ = state.request(&account, "PUT", &format!("me/player/shuffle?state=false{}", device_query.replace('?', "&")), None);
        let mut body = json!({ "context_uri": format!("spotify:playlist:{playlist}") });
        if let Some(position) = position {
            body["offset"] = json!({ "position": position });
        }
        let (status, value) = state.request(&account, "PUT", &format!("me/player/play{device_query}"), Some(&body))?;
        Ok(json!({ "status": status, "body": value }))
    })
    .await
}

/// Pauses playback on the active device.
#[tauri::command]
pub async fn spotify_pause(app: AppHandle, account: String) -> AppResult<()> {
    blocking(move || {
        app.state::<Spotify>().request(&account, "PUT", "me/player/pause", None)?;
        Ok(())
    })
    .await
}

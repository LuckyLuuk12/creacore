//! Thumbnails for the explorer; see `crate::thumbnails`.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};

use crate::convert::Converter;
use crate::error::{AppError, AppResult};

/// PNG bytes of a small preview of a picture or video.
#[tauri::command]
pub async fn thumbnail(app: AppHandle, converter: State<'_, Arc<Converter>>, path: String) -> AppResult<Response> {
    let cache = crate::thumbnails::cache_dir(app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?);
    let converter = converter.inner().clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        // Only an FFmpeg already found: looking for it again would slow every folder down.
        let ffmpeg = converter.programs(false).ffmpeg;
        crate::thumbnails::thumbnail(&PathBuf::from(path), &cache, ffmpeg.as_deref())
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))??;
    Ok(Response::new(bytes))
}

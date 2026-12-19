//! Video editor commands; see `crate::video` and `crate::media`.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::convert::Converter;
use crate::error::{AppError, AppResult};
use crate::media::MediaServer;
use crate::video::{ExportProject, Exports, MediaInfo};

/// Lets the webview stream these files through the `media` URL scheme.
#[tauri::command]
pub fn media_allow(server: State<'_, MediaServer>, paths: Vec<String>) {
    for path in paths {
        server.allow(&PathBuf::from(path));
    }
}

fn ffmpeg(converter: &Converter) -> AppResult<PathBuf> {
    let programs = converter.programs(false);
    let programs = if programs.ffmpeg.is_some() { programs } else { converter.programs(true) };
    programs.ffmpeg.ok_or_else(|| AppError::Command("FFmpeg is not installed. Install it from Converter: Show Conversion Tools.".into()))
}

#[tauri::command]
pub async fn video_probe(converter: State<'_, Arc<Converter>>, path: String) -> AppResult<MediaInfo> {
    let converter = converter.inner().clone();
    tauri::async_runtime::spawn_blocking(move || crate::video::probe(&ffmpeg(&converter)?, &PathBuf::from(path)))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[derive(Clone, serde::Serialize)]
struct ExportProgress {
    id: String,
    progress: f64,
}

/// Renders the timeline to `output`; progress arrives as `video://export-progress` events.
#[tauri::command]
pub async fn video_export(
    app: AppHandle,
    converter: State<'_, Arc<Converter>>,
    exports: State<'_, Exports>,
    project: ExportProject,
    output: String,
    id: String,
) -> AppResult<()> {
    let converter = converter.inner().clone();
    let exports = exports.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let program = ffmpeg(&converter)?;
        let events = id.clone();
        exports.run(&program, &project, &PathBuf::from(output), &id, move |progress| {
            let _ = app.emit("video://export-progress", ExportProgress { id: events.clone(), progress });
        })
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub fn video_export_cancel(exports: State<'_, Exports>, id: String) {
    exports.cancel(&id);
}

fn analysis(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(crate::video_analysis::cache_dir(app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?))
}

/// Bass, mids and treble of a file's sound over time (see `crate::video_analysis`).
#[tauri::command]
pub async fn video_sound_bands(app: AppHandle, converter: State<'_, Arc<Converter>>, path: String) -> AppResult<Response> {
    let converter = converter.inner().clone();
    let cache = analysis(&app)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || crate::video_analysis::sound_bands(&ffmpeg(&converter)?, &PathBuf::from(path), &cache))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;
    Ok(Response::new(bytes))
}

/// The most prominent colour of a video's picture, once a second.
#[tauri::command]
pub async fn video_frame_colors(app: AppHandle, converter: State<'_, Arc<Converter>>, path: String) -> AppResult<Response> {
    let converter = converter.inner().clone();
    let cache = analysis(&app)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || crate::video_analysis::frame_colors(&ffmpeg(&converter)?, &PathBuf::from(path), &cache))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;
    Ok(Response::new(bytes))
}

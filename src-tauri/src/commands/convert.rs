//! File converter commands; see `crate::convert`.

use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::convert::{Catalog, Converted, Converter, Target};
use crate::convert_tools::{self, Downloads, ToolState};
use crate::error::{AppError, AppResult, AtPath};

#[tauri::command]
pub async fn convert_catalog(converter: State<'_, Arc<Converter>>, refresh: bool) -> AppResult<Catalog> {
    let c = converter.inner().clone();
    tauri::async_runtime::spawn_blocking(move || Ok(c.catalog(refresh))).await.map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn convert_targets(converter: State<'_, Arc<Converter>>, path: String) -> AppResult<Vec<Target>> {
    let c = converter.inner().clone();
    tauri::async_runtime::spawn_blocking(move || Ok(c.targets(&PathBuf::from(path)))).await.map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn convert_file(converter: State<'_, Arc<Converter>>, source: String, target: String, overwrite: bool) -> AppResult<Converted> {
    let c = converter.inner().clone();
    tauri::async_runtime::spawn_blocking(move || c.convert(&PathBuf::from(source), &PathBuf::from(target), overwrite))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Installs a conversion tool with winget (Windows), then looks for tools again.
#[tauri::command]
pub async fn convert_install(converter: State<'_, Arc<Converter>>, tool: crate::convert::handlers::HandlerId) -> AppResult<Catalog> {
    let c = converter.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::convert::handlers::install(tool)?;
        Ok(c.catalog(true))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// The converter's build and where its downloaded tools are kept.
fn tool_folders(app: &AppHandle) -> AppResult<(PathBuf, PathBuf)> {
    let root = crate::p2r3::root(app).ok_or_else(|| AppError::Internal("the converter is not part of this build".into()))?;
    let store = crate::p2r3::store(app).ok_or_else(|| AppError::Internal("no data folder".into()))?;
    Ok((root, store))
}

/// The converter's tools that are not in the installer, and which of them are here.
#[tauri::command]
pub async fn convert_tools(app: AppHandle) -> AppResult<Vec<ToolState>> {
    let (root, store) = tool_folders(&app)?;
    tauri::async_runtime::spawn_blocking(move || convert_tools::list(&root, &store)).await.map_err(|e| AppError::Internal(e.to_string()))?
}

#[derive(Clone, Serialize)]
pub struct ToolProgress {
    received: u64,
    total: u64,
}

/// Downloads one of them from CreaCore's releases.
#[tauri::command]
pub async fn convert_tool_download(app: AppHandle, id: String, on_progress: Channel<ToolProgress>) -> AppResult<()> {
    let (root, store) = tool_folders(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let downloads = app.state::<Downloads>();
        let going = downloads.begin(&id)?;
        let result = convert_tools::install(&root, &store, &id, &going, |received, total| drop(on_progress.send(ToolProgress { received, total })));
        downloads.end(&id);
        result
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub fn convert_tool_stop(downloads: State<'_, Downloads>, id: String) {
    downloads.stop(&id);
}

#[tauri::command]
pub async fn convert_tool_remove(app: AppHandle, id: String) -> AppResult<()> {
    let (root, store) = tool_folders(&app)?;
    tauri::async_runtime::spawn_blocking(move || convert_tools::remove(&root, &store, &id)).await.map_err(|e| AppError::Internal(e.to_string()))?
}

/// Converts an Office file (Word, Excel, PowerPoint, OpenDocument) to PDF
/// with LibreOffice for viewing, and returns the PDF's path. The result is
/// cached in the temp folder until the source changes.
/// Where the PDFs of `office_preview` are kept.
pub fn preview_dir() -> PathBuf {
    std::env::temp_dir().join("creacore-preview")
}

#[tauri::command]
pub async fn office_preview(converter: State<'_, Arc<Converter>>, path: String) -> AppResult<String> {
    let converter = converter.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = PathBuf::from(&path);
        let meta = std::fs::metadata(&source).at(&source)?;
        let from = source.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        let programs = converter.programs(false);
        let programs = if programs.office.is_some() { programs } else { converter.programs(true) };
        if programs.office.is_none() {
            return Err(AppError::Command("LibreOffice is not installed. Install it from libreoffice.org to view Office files.".into()));
        }

        use std::hash::{Hash, Hasher};
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        path.hash(&mut hasher);
        meta.len().hash(&mut hasher);
        meta.modified().ok().hash(&mut hasher);
        let dir = preview_dir();
        std::fs::create_dir_all(&dir)?;
        let output = dir.join(format!("{:016x}.pdf", hasher.finish()));
        // Used again: keep it longer (see `clear_old` in lib.rs).
        let _ = std::fs::File::options().write(true).open(&output).and_then(|f| f.set_modified(std::time::SystemTime::now()));
        if !output.exists() {
            // Made next to it and then renamed: half a file would be shown from then on.
            let work = tempfile::tempdir_in(&dir)?;
            let made = work.path().join("preview.pdf");
            programs.run(crate::convert::handlers::HandlerId::Office, &source, &from, &made, "pdf")?;
            std::fs::rename(&made, &output).at(&output)?;
        }
        Ok(output.display().to_string())
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

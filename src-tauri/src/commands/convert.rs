//! File converter commands; see `crate::convert`.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::State;

use crate::convert::{Catalog, Converted, Converter, Target};
use crate::error::{AppError, AppResult};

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

/// Converts an Office file (Word, Excel, PowerPoint, OpenDocument) to PDF
/// with LibreOffice for viewing, and returns the PDF's path. The result is
/// cached in the temp folder until the source changes.
#[tauri::command]
pub async fn office_preview(converter: State<'_, Arc<Converter>>, path: String) -> AppResult<String> {
    let converter = converter.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = PathBuf::from(&path);
        let meta = std::fs::metadata(&source)?;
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
        let dir = std::env::temp_dir().join("creacore-preview");
        std::fs::create_dir_all(&dir)?;
        let output = dir.join(format!("{:016x}.pdf", hasher.finish()));
        if !output.exists() {
            programs.run(crate::convert::handlers::HandlerId::Office, &source, &from, &output, "pdf")?;
        }
        Ok(output.display().to_string())
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

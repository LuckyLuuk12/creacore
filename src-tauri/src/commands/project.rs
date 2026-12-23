//! Commands for the opened project folder (explorer and file operations).

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};
use crate::project::{self, Entry, ListOptions, ProjectWatcher};

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn fs_list_dir(path: String, options: Option<ListOptions>) -> AppResult<Vec<Entry>> {
    blocking(move || project::list_dir(Path::new(&path), &options.unwrap_or_default())).await
}

#[derive(serde::Serialize)]
pub struct FileList {
    files: Vec<String>,
    truncated: bool,
}

#[tauri::command]
pub async fn fs_list_files(root: String, options: Option<ListOptions>, limit: Option<usize>) -> AppResult<FileList> {
    blocking(move || {
        let (files, truncated) = project::list_files(Path::new(&root), &options.unwrap_or_default(), limit.unwrap_or(50_000))?;
        Ok(FileList { files, truncated })
    })
    .await
}

#[tauri::command]
pub async fn fs_stat(path: String) -> AppResult<Option<Entry>> {
    blocking(move || {
        let p = PathBuf::from(&path);
        if !p.exists() {
            return match project::archive::split(&p) {
                Some((file, inner)) => project::archive::stat(&file, &inner),
                None => Ok(None),
            };
        }
        Ok(project::to_entry(&p).ok())
    })
    .await
}

/// Makes a zip file of files and folders.
#[tauri::command]
pub async fn archive_create(paths: Vec<String>, to: String) -> AppResult<()> {
    blocking(move || project::archive::compress(&paths.iter().map(PathBuf::from).collect::<Vec<_>>(), Path::new(&to))).await
}

/// Unpacks an archive into a new folder.
#[tauri::command]
pub async fn archive_extract(path: String, to: String) -> AppResult<()> {
    blocking(move || {
        if Path::new(&to).exists() {
            return Err(AppError::InvalidArgument(format!("{to} already exists")));
        }
        project::archive::extract(Path::new(&path), "", Path::new(&to))
    })
    .await
}

#[tauri::command]
pub async fn fs_create(path: String, dir: bool) -> AppResult<()> {
    blocking(move || project::create(Path::new(&path), dir)).await
}

#[tauri::command]
pub async fn fs_rename(from: String, to: String) -> AppResult<()> {
    blocking(move || project::rename(Path::new(&from), Path::new(&to))).await
}

#[tauri::command]
pub async fn fs_copy(from: String, to: String) -> AppResult<String> {
    blocking(move || project::copy(Path::new(&from), Path::new(&to)).map(|p| p.display().to_string())).await
}

#[tauri::command]
pub async fn fs_delete(paths: Vec<String>, permanent: bool) -> AppResult<()> {
    blocking(move || project::delete(&paths.iter().map(PathBuf::from).collect::<Vec<_>>(), permanent)).await
}

#[tauri::command]
pub async fn project_watch(app: AppHandle, window: tauri::Window, root: String) -> AppResult<()> {
    if !Path::new(&root).is_dir() {
        return Err(AppError::InvalidArgument(format!("{root} is not a folder")));
    }
    // Recursive watches can take a while to set up (inotify adds one per folder): off the main thread.
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || app.state::<ProjectWatcher>().watch(app.clone(), label, root))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub fn project_unwatch(window: tauri::Window, watcher: State<'_, ProjectWatcher>) {
    watcher.stop(window.label());
}

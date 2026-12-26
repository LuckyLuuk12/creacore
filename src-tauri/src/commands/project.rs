//! Commands for the opened project folder (explorer and file operations).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State, WebviewWindow};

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

/// Running searches by the number the window gave them; false stops one.
static SEARCHES: Mutex<BTreeMap<(String, u32), Arc<AtomicBool>>> = Mutex::new(BTreeMap::new());

/// Streams files with one of `extensions` as they are found (`project::find_files`). True when there were more than `limit`.
#[tauri::command]
pub async fn fs_find_files(
    window: WebviewWindow,
    root: String,
    options: Option<ListOptions>,
    extensions: Vec<String>,
    skip_system: bool,
    limit: usize,
    id: u32,
    found: Channel<project::FoundBatch>,
) -> AppResult<bool> {
    let key = (window.label().to_string(), id);
    let going = Arc::new(AtomicBool::new(true));
    SEARCHES.lock().unwrap().insert(key.clone(), going.clone());
    let result = blocking(move || {
        project::find_files(Path::new(&root), &options.unwrap_or_default(), &extensions, skip_system, limit, |batch| {
            found.send(batch).is_ok() && going.load(Ordering::Relaxed)
        })
    })
    .await;
    SEARCHES.lock().unwrap().remove(&key);
    result
}

#[tauri::command]
pub fn fs_find_stop(window: WebviewWindow, id: u32) {
    if let Some(going) = SEARCHES.lock().unwrap().get(&(window.label().to_string(), id)) {
        going.store(false, Ordering::Relaxed);
    }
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

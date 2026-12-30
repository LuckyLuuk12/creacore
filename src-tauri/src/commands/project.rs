//! Commands for the opened project folder (explorer and file operations).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::error::{AppError, AppResult};
use crate::project::{self, Entry, ListOptions, ProjectWatcher};
use crate::util::{blocking, Locked};

#[tauri::command]
pub async fn fs_list_dir(path: String, options: Option<ListOptions>) -> AppResult<Vec<Entry>> {
    blocking(move || project::list_dir(Path::new(&path), &options.unwrap_or_default())).await
}

#[derive(serde::Serialize)]
pub struct FileList {
    files: Vec<String>,
    truncated: bool,
}

/// `fs_find_stop` with the same `id` ends it early.
#[tauri::command]
pub async fn fs_list_files(window: WebviewWindow, root: String, options: Option<ListOptions>, limit: Option<usize>, id: u32) -> AppResult<FileList> {
    walking(window, id, move |going| {
        let (files, truncated) = project::list_files(Path::new(&root), &options.unwrap_or_default(), limit.unwrap_or(50_000), || going.load(Ordering::Relaxed))?;
        Ok(FileList { files, truncated })
    })
    .await
}

/// Running searches by the number the window gave them; false stops one.
static SEARCHES: Mutex<BTreeMap<(String, u32), Arc<AtomicBool>>> = Mutex::new(BTreeMap::new());

/// Going through a whole disk takes long. More of these wait for their turn, so
/// that they never take every thread and leave none to open a folder or a file with.
static WALKS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(6);

/// Runs `walk` as search `id` of the window; its argument turns false when it has to stop.
async fn walking<T: Send + 'static>(window: WebviewWindow, id: u32, walk: impl FnOnce(&AtomicBool) -> AppResult<T> + Send + 'static) -> AppResult<T> {
    let key = (window.label().to_string(), id);
    let going = Arc::new(AtomicBool::new(true));
    SEARCHES.locked().insert(key.clone(), going.clone());
    let turn = WALKS.acquire().await;
    let result = blocking(move || walk(&going)).await;
    drop(turn);
    SEARCHES.locked().remove(&key);
    result
}

/// Streams files with one of `extensions` as they are found (`project::find_files`). True when there were more than `limit`.
#[tauri::command]
#[allow(clippy::too_many_arguments, reason = "they are the names the page sends")]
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
    walking(window, id, move |going| {
        project::find_files(Path::new(&root), &options.unwrap_or_default(), &extensions, skip_system, limit, |batch| {
            found.send(batch).is_ok() && going.load(Ordering::Relaxed)
        })
    })
    .await
}

#[tauri::command]
pub fn fs_find_stop(window: WebviewWindow, id: u32) {
    if let Some(going) = SEARCHES.locked().get(&(window.label().to_string(), id)) {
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
        project::archive::extract(Path::new(&path), "", Path::new(&to), project::archive::Uncopyable::LeaveOut)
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
    let how = if permanent { project::Delete::Forever } else { project::Delete::ToTrash };
    blocking(move || project::delete(&paths.iter().map(PathBuf::from).collect::<Vec<_>>(), how)).await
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

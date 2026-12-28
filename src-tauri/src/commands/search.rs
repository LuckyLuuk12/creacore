//! Find in Files (see `project::search`), disk usage and duplicates (see `project::scan`).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{Manager, State};

use crate::error::{AppError, AppResult};
use crate::project::scan::{self, Duplicates, Kinds, Progress, Usage};
use crate::project::search::{self, FileMatches, Query, Summary};

/// Running searches by the id the webview gave them.
#[derive(Default)]
pub struct Searches(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[tauri::command]
pub async fn search_start(searches: State<'_, Searches>, id: String, root: String, query: Query, found: Channel<FileMatches>) -> AppResult<Summary> {
    cancellable(&searches, id, move |cancel| {
        let found = Mutex::new(found);
        search::search(&PathBuf::from(root), &query, cancel, &|file| {
            let _ = found.lock().unwrap().send(file);
        })
    })
    .await
}

/// Runs work on a worker thread that `search_cancel` can stop.
async fn cancellable<T: Send + 'static>(searches: &Searches, id: String, work: impl FnOnce(&Arc<AtomicBool>) -> AppResult<T> + Send + 'static) -> AppResult<T> {
    let cancel = Arc::new(AtomicBool::new(false));
    searches.0.lock().unwrap().insert(id.clone(), cancel.clone());
    let result = tauri::async_runtime::spawn_blocking(move || work(&cancel)).await.map_err(|e| AppError::Internal(e.to_string()));
    searches.0.lock().unwrap().remove(&id);
    result?
}

#[tauri::command]
pub async fn folder_usage(searches: State<'_, Searches>, id: String, root: String, progress: Channel<Progress>) -> AppResult<Usage> {
    cancellable(&searches, id, move |cancel| {
        scan::usage(&PathBuf::from(root), cancel, &|p| {
            let _ = progress.send(p);
        })
    })
    .await
}

/// The kinds of files in the user's own Documents and Desktop, asked for in
/// the first start (docs/decisions/0072). Only counts leave this function.
#[tauri::command]
pub async fn file_kinds(app: tauri::AppHandle, searches: State<'_, Searches>, id: String, names: Vec<String>) -> AppResult<Kinds> {
    let roots: Vec<PathBuf> = [app.path().desktop_dir(), app.path().document_dir()].into_iter().flatten().collect();
    cancellable(&searches, id, move |cancel| Ok(scan::kinds(&roots, &names, Duration::from_secs(4), 200_000, cancel))).await
}

#[tauri::command]
pub async fn folder_duplicates(
    searches: State<'_, Searches>,
    id: String,
    root: String,
    min_size: u64,
    extensions: Vec<String>,
    skip: Vec<String>,
    progress: Channel<Progress>,
) -> AppResult<Duplicates> {
    cancellable(&searches, id, move |cancel| {
        let progress = Mutex::new(progress);
        scan::duplicates(&PathBuf::from(root), min_size, &extensions, &skip, cancel, &|p| {
            let _ = progress.lock().unwrap().send(p);
        })
    })
    .await
}

#[tauri::command]
pub fn search_cancel(searches: State<'_, Searches>, id: String) {
    if let Some(cancel) = searches.0.lock().unwrap().get(&id) {
        cancel.store(true, Ordering::Relaxed);
    }
}

//! Node.js for VS Code extensions; see `crate::node`.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};
use crate::node::{self, HostEvent, NodeHosts, NodeRuntime};

fn data_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path().app_data_dir().map_err(|e| AppError::Internal(e.to_string()))
}

async fn blocking<T: Send + 'static>(job: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(job).await.map_err(|e| AppError::Internal(e.to_string()))?
}

/// Node.js installations found on this computer, newest first.
#[tauri::command]
pub async fn node_find(app: AppHandle) -> AppResult<Vec<NodeRuntime>> {
    let root = data_dir(&app)?.join("node");
    blocking(move || Ok(node::find(&root))).await
}

/// The version of a Node.js binary the user picked, if it runs.
#[tauri::command]
pub async fn node_check(path: String) -> AppResult<Option<String>> {
    blocking(move || Ok(node::version_of(Path::new(&path)))).await
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallProgress {
    received: u64,
    total: Option<u64>,
}

/// Downloads the current Node.js LTS release from nodejs.org into the app data folder.
#[tauri::command]
pub async fn node_install_lts(app: AppHandle, on_progress: Channel<InstallProgress>) -> AppResult<NodeRuntime> {
    let root = data_dir(&app)?.join("node");
    blocking(move || node::install_lts(&root, |received, total| drop(on_progress.send(InstallProgress { received, total })))).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartedHost {
    id: u32,
    /// Where extensions keep their data.
    storage_root: String,
}

#[tauri::command]
pub fn node_host_start(app: AppHandle, window: tauri::Window, hosts: State<'_, NodeHosts>, node_path: String, cwd: Option<String>, on_event: Channel<HostEvent>) -> AppResult<StartedHost> {
    let cache = app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?;
    let storage = data_dir(&app)?.join("extension-storage");
    std::fs::create_dir_all(&storage)?;
    let id = hosts.start(window.label(), Path::new(&node_path), &cache, cwd.as_deref().map(Path::new), on_event)?;
    Ok(StartedHost { id, storage_root: storage.to_string_lossy().into_owned() })
}

#[tauri::command]
pub fn node_host_send(hosts: State<'_, NodeHosts>, id: u32, message: String) -> AppResult<()> {
    hosts.send(id, &message)
}

#[tauri::command]
pub fn node_host_stop(hosts: State<'_, NodeHosts>, id: u32) {
    hosts.stop(id);
}

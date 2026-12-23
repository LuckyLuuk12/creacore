//! Running notebooks; see `crate::kernel`. Messages go through
//! `node_host_send`, and `node_host_stop` ends it.

use std::path::Path;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};
use crate::kernel::{self, Python};
use crate::node::{HostEvent, NodeHosts};

/// Python installations for a notebook in a folder, the best fitting first.
#[tauri::command]
pub async fn kernel_find(folder: Option<String>) -> AppResult<Vec<Python>> {
    tauri::async_runtime::spawn_blocking(move || kernel::find(folder.as_deref().map(Path::new))).await.map_err(|e| AppError::Internal(e.to_string()))
}

#[tauri::command]
pub async fn kernel_start(app: AppHandle, window: tauri::Window, hosts: State<'_, NodeHosts>, python: String, cwd: Option<String>, on_event: Channel<HostEvent>) -> AppResult<u32> {
    let cache = app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?;
    kernel::start(&hosts, window.label(), Path::new(&python), &cache, cwd.as_deref().map(Path::new), on_event)
}

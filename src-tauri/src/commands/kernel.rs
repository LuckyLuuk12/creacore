//! Running notebooks; see `crate::kernel`. Messages go through
//! `node_host_send`, and `node_host_stop` ends it.

use std::path::Path;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::kernel::{self, Python};
use crate::node::{HostEvent, NodeHosts};
use crate::util::blocking;

/// Python installations for a notebook in a folder, the best fitting first.
#[tauri::command]
pub async fn kernel_find(folder: Option<String>) -> AppResult<Vec<Python>> {
    blocking(move || Ok(kernel::find(folder.as_deref().map(Path::new)))).await
}

#[tauri::command]
pub async fn kernel_start(app: AppHandle, window: tauri::Window, python: String, cwd: Option<String>, on_event: Channel<HostEvent>) -> AppResult<u32> {
    let cache = app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?;
    blocking(move || kernel::start(&app.state::<NodeHosts>(), window.label(), Path::new(&python), &cache, cwd.as_deref().map(Path::new), on_event)).await
}

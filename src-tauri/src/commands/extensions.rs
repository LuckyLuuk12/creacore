//! VS Code extensions; see `crate::extensions`.

use std::path::PathBuf;

use serde_json::Value;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::extensions::{self, Installed};

fn root(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| AppError::Internal(e.to_string()))?.join("extensions"))
}

async fn blocking<T: Send + 'static>(job: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(job).await.map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn extensions_search(query: String, category: Option<String>, offset: u32, size: u32, sort: String) -> AppResult<Value> {
    blocking(move || extensions::get_json(&extensions::search_url(&query, category.as_deref(), offset, size, &sort))).await
}

#[tauri::command]
pub async fn extensions_details(namespace: String, name: String) -> AppResult<Value> {
    blocking(move || extensions::get_json(&extensions::details_url(&namespace, &name, None))).await
}

/// Text from Open VSX (a readme or changelog link from the details).
#[tauri::command]
pub async fn extensions_text(url: String) -> AppResult<String> {
    blocking(move || extensions::get_text(&url)).await
}

#[tauri::command]
pub async fn extensions_install(app: AppHandle, namespace: String, name: String, version: Option<String>) -> AppResult<Installed> {
    let root = root(&app)?;
    blocking(move || extensions::download_and_install(&root, &namespace, &name, version.as_deref())).await
}

#[tauri::command]
pub async fn extensions_install_file(app: AppHandle, path: String) -> AppResult<Installed> {
    let root = root(&app)?;
    blocking(move || {
        if std::fs::metadata(&path)?.len() > extensions::MAX_PACKAGE {
            return Err(AppError::InvalidArgument("the package is too large".into()));
        }
        extensions::install(&root, &std::fs::read(path)?)
    })
    .await
}

#[tauri::command]
pub async fn extensions_list(app: AppHandle) -> AppResult<Vec<Installed>> {
    let root = root(&app)?;
    blocking(move || Ok(extensions::list(&root))).await
}

#[tauri::command]
pub async fn extensions_uninstall(app: AppHandle, id: String) -> AppResult<()> {
    let root = root(&app)?;
    blocking(move || extensions::uninstall(&root, &id)).await
}

/// Bytes of a file inside an installed extension.
#[tauri::command]
pub async fn extensions_read(app: AppHandle, id: String, path: String) -> AppResult<Response> {
    let root = root(&app)?;
    blocking(move || extensions::read(&root, &id, &path)).await.map(Response::new)
}

use serde::Serialize;
use tauri::Manager;

use crate::error::{AppError, AppResult};
use crate::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    name: String,
    version: String,
    platform: &'static str,
    arch: &'static str,
    debug: bool,
    state_dir: String,
}

/// Static information about the running application, fetched once at startup.
#[tauri::command]
pub fn app_info(app: tauri::AppHandle, state: tauri::State<'_, AppState>) -> AppResult<AppInfo> {
    let package = app.package_info();
    Ok(AppInfo {
        name: package.name.clone(),
        version: package.version.to_string(),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        debug: cfg!(debug_assertions),
        state_dir: state.store.root().display().to_string(),
    })
}

/// Opens the developer tools of the calling window (debug builds only).
#[tauri::command]
pub fn open_devtools(window: tauri::WebviewWindow) {
    #[cfg(debug_assertions)]
    window.open_devtools();
    #[cfg(not(debug_assertions))]
    let _ = window;
}

/// Directory holding application state documents (settings, layouts, session).
pub fn state_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("creacore"))
        .join("state")
}

/// True when `plugins.updater` in tauri.conf.json carries a public key and
/// at least one endpoint, i.e. the updater plugin can be registered.
pub fn updater_configured(app: &tauri::AppHandle) -> bool {
    let Some(updater) = app.config().plugins.0.get("updater") else {
        return false;
    };
    let has_key = updater
        .get("pubkey")
        .and_then(|v| v.as_str())
        .is_some_and(|k| !k.trim().is_empty());
    let has_endpoint = updater
        .get("endpoints")
        .and_then(|v| v.as_array())
        .is_some_and(|e| !e.is_empty());
    has_key && has_endpoint
}

/// Whether update checks are available in this build.
#[tauri::command]
pub fn updater_available(app: tauri::AppHandle) -> bool {
    cfg!(desktop) && updater_configured(&app)
}

/// Opens another application window, optionally on a folder, at a screen
/// position, with documents handed over from another window. The window
/// copies the main window's configuration; the folder and documents reach
/// the page as `window.__CREACORE_WINDOW__`, read before the app starts.
///
/// Async on purpose: building a window from a synchronous command deadlocks
/// on Windows (WebView2).
#[tauri::command]
pub async fn window_open(
    app: tauri::AppHandle,
    folder: Option<String>,
    documents: Option<serde_json::Value>,
    x: Option<f64>,
    y: Option<f64>,
) -> AppResult<String> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NEXT: AtomicUsize = AtomicUsize::new(1);

    let mut config = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or_else(|| AppError::Internal("no window configuration".into()))?;
    let label = loop {
        let label = format!("window-{}", NEXT.fetch_add(1, Ordering::Relaxed));
        if app.get_webview_window(&label).is_none() {
            break label;
        }
    };
    config.label = label.clone();
    config.center = false;
    if let (Some(x), Some(y)) = (x, y) {
        config.x = Some(x);
        config.y = Some(y);
    }
    let init = serde_json::json!({ "secondary": true, "folder": folder, "documents": documents });
    tauri::WebviewWindowBuilder::from_config(&app, &config)
        .map_err(|e| AppError::Internal(e.to_string()))?
        .initialization_script(format!("window.__CREACORE_WINDOW__ = {init};"))
        .build()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(label)
}

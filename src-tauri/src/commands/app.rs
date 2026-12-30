use serde::Serialize;
use tauri::Manager;

use crate::error::{AppError, AppResult};
use crate::AppState;
#[cfg(desktop)]
use crate::util::Locked;

/// The window of the configuration; others are `window-1` and on.
const MAIN: &str = "main";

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

/// Opens the developer tools of the calling window. The page offers this in
/// Developer Mode only. On macOS and Linux, nothing happens in a window that
/// was made without it.
#[tauri::command]
pub fn open_devtools(window: tauri::WebviewWindow) {
    window.open_devtools();
}

/// Whether a new window gets the developer tools: with Developer Mode on, and
/// always in debug builds. Phones only have them in debug builds, as they
/// would be open to any computer on the cable.
fn wants_devtools<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    let on = || app.try_state::<AppState>().and_then(|state| state.store.read("settings").ok().flatten()).is_some_and(|text| developer_mode(&text));
    cfg!(debug_assertions) || (cfg!(desktop) && on())
}

/// Reads `developer.mode` from the settings as the page stores them.
fn developer_mode(settings: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(settings).is_ok_and(|s| s["data"]["user"]["developer.mode"] == true)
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

/// CreaCore was started while it runs: its main window comes to the front.
/// When that one was closed and only others are left, it opens again, with
/// the folder and files it had. The files of the second start wait in
/// `LaunchPaths` until the page asks for them, also when it still loads.
#[cfg(desktop)]
pub fn launched_again<R: tauri::Runtime>(app: &tauri::AppHandle<R>, paths: Vec<String>) {
    use super::file_types::{LaunchPaths, OPEN_PATHS_EVENT};
    use tauri::Emitter;

    let files = !paths.is_empty();
    app.state::<LaunchPaths>().0.locked().extend(paths);
    if let Some(window) = app.get_webview_window(MAIN) {
        if files {
            let _ = app.emit_to(MAIN, OPEN_PATHS_EVENT, ());
        }
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    // Not here: this runs on the main thread, which building a window waits for on Windows.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = open_main(&app) {
            log::error!("the main window could not be opened again: {error}");
        }
    });
}

/// Builds the main window as it is configured. It starts hidden, and its page shows it.
/// Not made by Tauri itself (`create` in tauri.conf.json), as the developer tools depend on a setting.
pub fn open_main<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<()> {
    let config = app.config().app.windows.iter().find(|w| w.label == MAIN).cloned().unwrap_or_default();
    tauri::WebviewWindowBuilder::from_config(app, &config)?.devtools(wants_devtools(app)).build().map(|_| ())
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
        .devtools(wants_devtools(&app))
        .initialization_script(format!("window.__CREACORE_WINDOW__ = {init};"))
        .build()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(label)
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use crate::commands::file_types::{LaunchPaths, OPEN_PATHS_EVENT};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::Listener;

    #[test]
    fn developer_mode_is_off_unless_chosen() {
        assert!(developer_mode(r#"{"version":1,"data":{"user":{"developer.mode":true},"workspaces":{}}}"#));
        for other in ["", "{}", "[]", r#"{"version":1,"data":{"user":{}}}"#, r#"{"version":1,"data":{"user":{"developer.mode":false}}}"#, r#"{"version":1,"data":{"user":{"developer.mode":"true"}}}"#] {
            assert!(!developer_mode(other), "{other}");
        }
    }

    #[test]
    fn a_second_launch_opens_the_main_window_again() {
        let app = mock_builder().manage(LaunchPaths::default()).build(mock_context(noop_assets())).unwrap();
        let handle = app.handle().clone();
        // The main window was closed, another one is still there.
        tauri::WebviewWindowBuilder::new(&app, "window-1", Default::default()).build().unwrap();
        assert!(handle.get_webview_window(MAIN).is_none());
        launched_again(&handle, vec!["a.txt".into()]);
        for _ in 0..200 {
            if handle.get_webview_window(MAIN).is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let window = handle.get_webview_window(MAIN).expect("the main window is back");
        let waiting = || handle.state::<LaunchPaths>().0.locked().clone();
        assert_eq!(waiting(), ["a.txt"]);

        // Now that it is there, it is told, and what it has not taken yet stays.
        let told = Arc::new(AtomicUsize::new(0));
        let count = told.clone();
        window.listen(OPEN_PATHS_EVENT, move |_| {
            count.fetch_add(1, Ordering::Relaxed);
        });
        launched_again(&handle, vec!["b.txt".into()]);
        launched_again(&handle, vec![]);
        assert_eq!(told.load(Ordering::Relaxed), 1);
        assert_eq!(waiting(), ["a.txt", "b.txt"]);
        assert_eq!(handle.webview_windows().len(), 2);
    }
}

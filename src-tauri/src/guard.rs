//! What stands between opened files and the backend (docs/decisions/0065):
//! the key for backend calls goes to the app's own page only, and a network
//! computer is contacted only after the person said so.

use tauri::ipc::{Invoke, InvokeBody};
use tauri::Runtime;

/// The script that lets a page call the backend, for the main page alone.
pub fn ipc_script() -> String {
    let dev = cfg!(debug_assertions);
    let origin = option_env!("TAURI_DEV_ORIGIN").unwrap_or("http://localhost:1420");
    include_str!("ipc-main-page.js")
        .replace("__OS_NAME__", &format!("{:?}", std::env::consts::OS))
        .replace("__DEV_ORIGIN__", &format!("{origin:?}"))
        .replace("__DEV__", if dev { "true" } else { "false" })
}

/// Arguments that hold text of a file or a message, not a place.
const NOT_PLACES: [&str; 15] = ["text", "prompt", "html", "contents", "content", "message", "data", "query", "url", "body", "patch", "value", "title", "pattern", "replace"];

/// Whether a device path (what follows `\\?\` or `\\.\`) is on a disk of this
/// computer. Windows has many other names there that lead to the network
/// (`GLOBALROOT\Device\Mup\server`), so only the known ones count, and none
/// that goes back up from them (`C:\..\UNC\server`).
fn on_own_disk(device: &str) -> bool {
    let disk = device.split('\\').next().unwrap_or_default();
    let letter = disk.len() == 2 && disk.ends_with(':') && disk.starts_with(|c: char| c.is_ascii_alphabetic());
    let volume = disk.get(..7).is_some_and(|v| v.eq_ignore_ascii_case("Volume{"));
    (letter || volume) && !goes_up(device)
}

/// Whether a part is `.` or `..`; Windows leaves out dots and spaces at its end.
fn goes_up(path: &str) -> bool {
    path.split('\\').any(|part| part.starts_with('.') && part.trim_end_matches(['.', ' ']).is_empty())
}

/// The other computer a Windows path is on (`\\server\share\...`), in lower
/// case. For a device path that may be on one, all of the path.
pub(crate) fn server_of(path: &str) -> Option<String> {
    let path = path.replace('/', "\\");
    // `\??\` is what Windows itself makes of `\\?\`.
    let device = ["\\\\?\\", "\\\\.\\", "\\??\\"].iter().find_map(|start| path.strip_prefix(start));
    let rest = match device {
        // `\\?\UNC\server\share`
        Some(device) if device.get(..4).is_some_and(|head| head.eq_ignore_ascii_case("UNC\\")) && !goes_up(device) => &device[4..],
        Some(device) => return (!on_own_disk(device)).then(|| device.to_lowercase()),
        None => path.strip_prefix("\\\\")?,
    };
    let name = rest.trim_start_matches('\\').split('\\').next()?.to_lowercase();
    let host = name.split('@').next().unwrap_or_default();
    let here = matches!(host, "" | "localhost" | "127.0.0.1" | "wsl$" | "wsl.localhost");
    (!here && !name.contains(char::is_whitespace)).then_some(name)
}

/// The network paths in the arguments of a call.
fn places(value: &serde_json::Value, key: &str, out: &mut Vec<String>) {
    use serde_json::Value;
    match value {
        Value::String(s) if !NOT_PLACES.contains(&key) && s.len() < 33_000 && !s.contains('\n') && server_of(s).is_some() => out.push(s.clone()),
        Value::Array(list) => list.iter().for_each(|v| places(v, key, out)),
        Value::Object(map) => map.iter().for_each(|(k, v)| places(v, k, out)),
        _ => {}
    }
}

fn network_places<R: Runtime>(invoke: &Invoke<R>) -> Vec<String> {
    let mut out = Vec::new();
    if let InvokeBody::Json(value) = invoke.message.payload() {
        places(value, "", &mut out);
    }
    // Calls with bytes name their file in a header.
    for value in invoke.message.headers().values() {
        if let Some(text) = value.to_str().ok().and_then(|v| crate::commands::images::percent_decode(v).ok()) {
            if server_of(&text).is_some() {
                out.push(text);
            }
        }
    }
    out
}

/// Runs a call, after asking when it goes to a computer that was not allowed
/// before. A file can name such a place (a picture, a texture), and Windows
/// then signs in there by itself, which gives that computer a proof of the
/// password.
pub fn checked<R: Runtime>(handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    let handler = std::sync::Arc::new(handler);
    move |invoke| {
        if !cfg!(windows) {
            return handler(invoke);
        }
        let places = network_places(&invoke);
        if places.is_empty() {
            return handler(invoke);
        }
        #[cfg(windows)]
        {
            let handler = handler.clone();
            // The question waits for an answer, which the main thread may not.
            std::thread::spawn(move || {
                let webview = invoke.message.webview();
                match places.iter().find(|p| !ask::allowed(&webview, p)) {
                    None => {
                        handler(invoke);
                    }
                    Some(path) => invoke.resolver.reject(crate::error::AppError::Command(format!("{path} is on another computer, which was not allowed"))),
                }
            });
        }
        true
    }
}

#[cfg(windows)]
mod ask {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use crate::util::Locked;

    use tauri::{Manager, Runtime};
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

    const KEY: &str = "network-computers";

    /// Whether `path` may be opened. Yes is remembered, no until CreaCore closes.
    pub fn allowed<R: Runtime>(webview: &tauri::Webview<R>, path: &str) -> bool {
        static ANSWERS: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
        let Some(server) = super::server_of(path) else { return true };
        let state = webview.try_state::<crate::AppState>();
        // Held while asking: one question for all calls to the same computer.
        let mut answers = ANSWERS
            .get_or_init(|| {
                let saved = state.as_ref().and_then(|s| s.store.read(KEY).ok().flatten());
                let saved: Vec<String> = saved.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
                Mutex::new(saved.into_iter().map(|s| (s, true)).collect())
            })
            .locked();
        if let Some(answer) = answers.get(&server) {
            return *answer;
        }
        let shown: String = path.chars().filter(|c| !c.is_control()).take(300).collect();
        let yes = webview
            .dialog()
            .message(format!("\"{shown}\" is on the computer \"{server}\" in the network. Windows signs in there with your account.\n\nConnect only when you know this computer. A file from the internet can name such a place to get at your password."))
            .title("Connect to another computer?")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom("Connect".into(), "Don't Connect".into()))
            .parent(&webview.window())
            .blocking_show();
        answers.insert(server, yes);
        if yes {
            if let Some(state) = state {
                let mut names: Vec<&String> = answers.iter().filter(|(_, yes)| **yes).map(|(name, _)| name).collect();
                names.sort();
                let _ = state.store.write(KEY, &serde_json::to_string(&names).unwrap_or_default());
            }
        }
        yes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_other_computers() {
        for (path, server) in [
            (r"\\Evil.example\share\a.png", Some("evil.example")),
            ("//evil/share/a.png", Some("evil")),
            (r"/\evil/share", Some("evil")),
            (r"\\?\UNC\evil\share\a", Some("evil")),
            (r"\\.\unc\evil\share", Some("evil")),
            (r"\\evil@SSL@443\dav\a", Some("evil@ssl@443")),
            (r"\\evil", Some("evil")),
            (r"\\?\C:\a.txt", None),
            (r"\??\UNC\evil\share", Some("evil")),
            (r"\??\C:\a.txt", None),
            (r"\\?\Volume{0f}\a.txt", None),
            (r"\\.\GLOBALROOT\Device\Mup\Evil\a", Some(r"globalroot\device\mup\evil\a")),
            (r"\\?\GLOBALROOT\??\UNC\evil\a", Some(r"globalroot\??\unc\evil\a")),
            (r"\\.\Global\UNC\evil\a", Some(r"global\unc\evil\a")),
            ("//?/C:/../UNC/evil/a", Some(r"c:\..\unc\evil\a")),
            (r"\\.\C:\.. \UNC\evil", Some(r"c:\.. \unc\evil")),
            (r"\\.\.\UNC\evil", Some(r".\unc\evil")),
            (r"\\?\\UNC\evil", Some(r"\unc\evil")),
            (r"\\.\UNC\localhost\..\evil", Some(r"unc\localhost\..\evil")),
            (r"\\?\C:\a\...b\.git", None),
            (r"\\?\UNC\localhost\c$", None),
            (r"\\wsl$\Ubuntu\home", None),
            (r"\\localhost\c$", None),
            (r"C:\a\\b", None),
            ("/home/a", None),
            ("// a comment/with a slash", None),
            ("", None),
        ] {
            assert_eq!(server_of(path).as_deref(), server, "{path}");
        }
    }

    #[test]
    fn looks_at_places_and_not_at_text() {
        let mut found = Vec::new();
        places(&serde_json::json!({ "path": "C:\\a", "text": "//a/b", "clips": [{ "file": "//evil/x" }], "paths": ["\\\\other\\y"] }), "", &mut found);
        found.sort();
        assert_eq!(found, ["//evil/x", "\\\\other\\y"]);
    }

    #[test]
    fn only_the_main_page_gets_the_key() {
        let script = ipc_script();
        for left in ["__OS_NAME__", "__DEV__", "__DEV_ORIGIN__", "__TEMPLATE", "__RAW"] {
            assert!(!script.contains(left), "{left}");
        }
        assert_eq!(script.matches("__INVOKE_KEY__").count(), 1);
        assert!(script.find("window.top !== window").unwrap() < script.find("__INVOKE_KEY__").unwrap());
        // The script is a copy of Tauri's: compare it, then change the number here.
        assert_eq!(tauri::VERSION, "2.13.1");
    }
}

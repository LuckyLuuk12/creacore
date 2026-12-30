//! Files that come from outside the app: dropped from the file manager or
//! copied to the system clipboard (docs/decisions/0028).
//!
//! Native window drag and drop stays off (`dragDropEnabled: false`) because
//! it would take HTML5 drag and drop away from the webview, which the
//! workbench uses for tabs, panels and the explorer. The webview handles the
//! drop itself and only asks here for the real paths:
//! - Windows: the page posts the dropped `File` objects with
//!   `chrome.webview.postMessageWithAdditionalObjects`; WebView2 gives the
//!   host their paths, which are sent back as a `creacore://dropped-paths`
//!   event to the same webview.
//! - Other platforms: the page reads `text/uri-list` where the webview offers
//!   it, else falls back to the file contents.

use std::collections::HashSet;
#[cfg(desktop)]
use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use crate::util::Locked;

/// Event with the paths of one drop, sent to the webview that asked.
pub const DROP_EVENT: &str = "creacore://dropped-paths";

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DroppedPaths {
    pub id: String,
    pub paths: Vec<String>,
}

/// The id of a drop message (`{"creacoreDrop": "<id>"}`), or None for any other message.
pub fn drop_id(json: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    let id = value.get("creacoreDrop")?.as_str()?;
    (!id.is_empty() && id.len() <= 64).then(|| id.to_string())
}

/// Webviews whose drop messages are handled, by label.
#[derive(Default)]
pub struct DropBridge {
    hooked: Mutex<HashSet<String>>,
    /// Kept for the app's lifetime: on Linux the clipboard owner must stay alive
    /// for what it set to remain pasteable.
    #[cfg(desktop)]
    clipboard: Mutex<Option<arboard::Clipboard>>,
}

impl DropBridge {
    /// Starts handling drop messages of `webview`; does nothing when it already is.
    pub fn enable<R: tauri::Runtime>(&self, webview: &tauri::Webview<R>) -> Result<bool, String> {
        let label = webview.label().to_string();
        let mut hooked = self.hooked.locked();
        if hooked.contains(&label) {
            return Ok(true);
        }
        let supported = hook(webview)?;
        if supported {
            hooked.insert(label);
        }
        Ok(supported)
    }

    /// A closed window's webview goes; a new one with the same label is hooked again.
    pub fn forget(&self, label: &str) {
        self.hooked.locked().remove(label);
    }

    #[cfg(desktop)]
    fn with_clipboard<T>(&self, f: impl FnOnce(&mut arboard::Clipboard) -> Result<T, arboard::Error>) -> Result<T, String> {
        let mut slot = self.clipboard.locked();
        if slot.is_none() {
            *slot = Some(arboard::Clipboard::new().map_err(|e| e.to_string())?);
        }
        f(slot.as_mut().expect("clipboard was just created")).map_err(|e| e.to_string())
    }

    /// Paths of files copied in the file manager (or with `set_clipboard_paths`); empty when there are none.
    #[cfg(desktop)]
    pub fn clipboard_paths(&self) -> Vec<String> {
        self.with_clipboard(|c| c.get().file_list())
            .map(|list| list.into_iter().map(|p| p.display().to_string()).collect())
            .unwrap_or_default()
    }

    /// Puts files on the clipboard so the file manager (or the app) can paste them.
    #[cfg(desktop)]
    pub fn set_clipboard_paths(&self, paths: &[String]) -> Result<(), String> {
        let list: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
        self.with_clipboard(|c| c.set().file_list(&list))
    }

    /// Text from another device (shared clipboard); works without the window having focus.
    #[cfg(desktop)]
    pub fn set_clipboard_text(&self, text: &str) -> Result<(), String> {
        self.with_clipboard(|c| c.set_text(text))
    }

    #[cfg(mobile)]
    pub fn set_clipboard_text(&self, _text: &str) -> Result<(), String> {
        Err("not available on this system".into())
    }

    /// Phones have no file lists on their clipboard.
    #[cfg(mobile)]
    pub fn clipboard_paths(&self) -> Vec<String> {
        Vec::new()
    }

    #[cfg(mobile)]
    pub fn set_clipboard_paths(&self, _paths: &[String]) -> Result<(), String> {
        Err("copying files is not available on this system".into())
    }
}

#[cfg(windows)]
fn hook<R: tauri::Runtime>(webview: &tauri::Webview<R>) -> Result<bool, String> {
    use tauri::{Emitter, Manager};
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2};
    use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
    use windows_core::{Interface, PWSTR};

    let app = webview.app_handle().clone();
    let label = webview.label().to_string();
    webview
        // SAFETY: WebView2 calls this and the handler on its own thread, with interfaces that
        // live during the call; each string is freed once, by `take_pwstr`.
        .with_webview(move |platform| unsafe {
            let core = match platform.controller().CoreWebView2() {
                Ok(core) => core,
                Err(error) => return log::warn!("drop bridge: no CoreWebView2: {error}"),
            };
            let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut json = PWSTR::null();
                // Messages of the IPC bridge are strings and go to wry's own handler.
                if args.WebMessageAsJson(&mut json).is_err() {
                    return Ok(());
                }
                let Some(id) = drop_id(&take_pwstr(json)) else { return Ok(()) };
                let mut paths = Vec::new();
                if let Ok(objects) = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>().and_then(|a| a.AdditionalObjects()) {
                    let mut count = 0u32;
                    objects.Count(&mut count)?;
                    for index in 0..count {
                        let Ok(file) = objects.GetValueAtIndex(index).and_then(|o| o.cast::<ICoreWebView2File>()) else { continue };
                        let mut path = PWSTR::null();
                        if file.Path(&mut path).is_ok() {
                            paths.push(take_pwstr(path));
                        }
                    }
                }
                if let Err(error) = app.emit_to(tauri::EventTarget::webview(&label), DROP_EVENT, DroppedPaths { id, paths }) {
                    log::warn!("drop bridge: could not send paths: {error}");
                }
                Ok(())
            }));
            let mut token = 0i64;
            if let Err(error) = core.add_WebMessageReceived(&handler, &mut token) {
                log::warn!("drop bridge: could not listen for messages: {error}");
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(not(windows))]
fn hook<R: tauri::Runtime>(_webview: &tauri::Webview<R>) -> Result<bool, String> {
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_drop_ids() {
        assert_eq!(drop_id(r#"{"creacoreDrop":"d1"}"#).as_deref(), Some("d1"));
        assert_eq!(drop_id(r#""creacoreDrop""#), None);
        assert_eq!(drop_id(r#"{"cmd":"x"}"#), None);
        assert_eq!(drop_id(r#"{"creacoreDrop":""}"#), None);
        assert_eq!(drop_id("not json"), None);
    }
}

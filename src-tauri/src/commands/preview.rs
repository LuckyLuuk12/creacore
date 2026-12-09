//! Live HTML previews; see `crate::preview`.

use std::path::PathBuf;

use tauri::State;

use crate::preview::PreviewServer;

/// Shows `html` as the live preview of the page at `path`; returns nothing,
/// the frontend builds the `preview` URL from `id` and the file name.
#[tauri::command]
pub fn html_preview_set(server: State<'_, PreviewServer>, id: String, path: String, html: String) {
    server.set(&id, &PathBuf::from(path), html);
}

#[tauri::command]
pub fn html_preview_close(server: State<'_, PreviewServer>, id: String) {
    server.remove(&id);
}

//! Serves the p2r3/convert web build (scripts/build-convert.ts) through the
//! `p2r3` URL scheme (`http://p2r3.localhost/` on Windows, `p2r3://localhost/`
//! elsewhere). The converter module loads it in a hidden frame and calls it
//! through a small bridge (docs/decisions/0038).

use std::path::{Component, Path, PathBuf};

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime};

/// The folder with the build: bundled as a resource, or, in development,
/// where the build script put it.
pub fn root<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let bundled = app.path().resource_dir().ok().map(|dir| dir.join("resources").join("convert"));
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join("convert");
    [bundled, Some(source)].into_iter().flatten().find(|dir| dir.join("index.html").is_file())
}

/// Where downloaded tools are kept (see convert_tools.rs).
pub fn store<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|dir| dir.join("converter-tools"))
}

fn mime_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(code).body(Vec::new()).unwrap()
}

/// The path as the manifest writes it.
fn decoded_name(relative: &Path) -> String {
    relative.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")
}

pub fn respond<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(root) = root(app) else {
        return status(StatusCode::NOT_FOUND);
    };
    let raw = request.uri().path().trim_start_matches('/');
    let Ok(decoded) = crate::commands::images::percent_decode(raw) else {
        return status(StatusCode::BAD_REQUEST);
    };
    let relative = if decoded.is_empty() { "index.html".to_string() } else { decoded };
    let relative = Path::new(&relative);
    // Only plain names below the build folder.
    if relative.components().any(|c| !matches!(c, Component::Normal(_))) {
        return status(StatusCode::FORBIDDEN);
    }
    let mut path = root.join(relative);
    if !path.is_file() {
        // A file of a tool that is not in the installer.
        let name = decoded_name(relative);
        if let Some(found) = store(app).and_then(|store| crate::convert_tools::find(&root, &store, &name)) {
            path = found;
        }
    }
    let head = request.method() == tauri::http::Method::HEAD;
    match std::fs::metadata(&path) {
        Ok(meta) if meta.is_file() => {
            let body = if head { Ok(Vec::new()) } else { std::fs::read(&path) };
            match body {
                Ok(body) => Response::builder()
                    .header(header::CONTENT_TYPE, mime_of(&path))
                    .header(header::CONTENT_LENGTH, meta.len())
                    .header(header::CACHE_CONTROL, "no-cache")
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .body(body)
                    .unwrap(),
                Err(_) => status(StatusCode::INTERNAL_SERVER_ERROR),
            }
        }
        _ => status(StatusCode::NOT_FOUND),
    }
}

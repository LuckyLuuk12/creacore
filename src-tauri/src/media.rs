//! Streams local media files to the webview through the `media` URL scheme
//! (`http://media.localhost/<path>` on Windows, `media://localhost/<path>`
//! elsewhere), with byte ranges so videos can seek. Only files the app
//! allowed (`media_allow`, called when a file is opened or dropped into an
//! edit) are served.

use std::collections::HashSet;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::http::{header, Request, Response, StatusCode};

/// Largest slice sent for one request; players ask for the rest.
const CHUNK: u64 = 4 * 1024 * 1024;

#[derive(Default)]
pub struct MediaServer {
    allowed: Mutex<HashSet<String>>,
}

fn key(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) { text.to_lowercase() } else { text }
}

impl MediaServer {
    pub fn allow(&self, path: &Path) {
        self.allowed.lock().unwrap_or_else(|e| e.into_inner()).insert(key(path));
    }

    fn is_allowed(&self, path: &Path) -> bool {
        self.allowed.lock().unwrap_or_else(|e| e.into_inner()).contains(&key(path))
    }

    pub fn respond(&self, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
        let raw = request.uri().path().trim_start_matches('/');
        let Ok(decoded) = crate::commands::images::percent_decode(raw) else {
            return status(StatusCode::BAD_REQUEST);
        };
        let path = PathBuf::from(decoded);
        if !self.is_allowed(&path) {
            return status(StatusCode::FORBIDDEN);
        }
        let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_string);
        let mut response = serve(&path, range.as_deref()).unwrap_or_else(|_| status(StatusCode::NOT_FOUND));
        // Scripts of the app may read these (audio analysis); pages shown in previews may not.
        if let Some(origin) = request.headers().get(header::ORIGIN).filter(|o| o.to_str().is_ok_and(app_origin)) {
            response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
        }
        response.headers_mut().insert(header::VARY, header::HeaderValue::from_static("Origin"));
        response
    }
}

/// The app's own page: `tauri://localhost` or `http(s)://tauri.localhost`, and
/// the dev server in debug builds. Previews (sandboxed, origin "null") are not.
fn app_origin(origin: &str) -> bool {
    matches!(origin, "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost")
        || (cfg!(debug_assertions) && (origin.starts_with("http://localhost:") || origin.starts_with("http://127.0.0.1:")))
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(code).body(Vec::new()).unwrap()
}

pub fn mime_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "ogv" => "video/ogg",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json",
        "txt" | "md" => "text/plain; charset=utf-8",
        "xml" => "application/xml",
        "wasm" => "application/wasm",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

/// `bytes=a-b`, `bytes=a-` or `bytes=-n` as an inclusive range within `total`.
pub fn parse_range(header: &str, total: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    if total == 0 {
        return None;
    }
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        (total.saturating_sub(n), total - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() { total - 1 } else { b.parse::<u64>().ok()?.min(total - 1) };
        (start, end)
    };
    let end = end.min(start.saturating_add(CHUNK - 1));
    (start <= end && start < total).then_some((start, end))
}

pub(crate) fn serve(path: &Path, range: Option<&str>) -> std::io::Result<Response<Vec<u8>>> {
    let mut file = std::fs::File::open(path)?;
    let total = file.metadata()?.len();
    // Without a range the first chunk is sent as a partial response: players ask for the rest.
    let (start, end) = match range {
        Some(r) => match parse_range(r, total) {
            Some(r) => r,
            None => {
                return Ok(Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                    .body(Vec::new())
                    .unwrap())
            }
        },
        None if total <= CHUNK => (0, total.saturating_sub(1)),
        None => (0, CHUNK - 1),
    };
    let length = if total == 0 { 0 } else { end - start + 1 };
    let mut body = vec![0u8; length as usize];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut body)?;
    let partial = range.is_some() || length < total;
    let mut builder = Response::builder()
        .status(if partial { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK })
        .header(header::CONTENT_TYPE, mime_of(path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, length.to_string());
    if partial {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"));
    }
    Ok(builder.body(body).unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ranges() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=0-", 100 * 1024 * 1024), Some((0, CHUNK - 1)));
        assert_eq!(parse_range("bytes=5-99999999", 100 * 1024 * 1024), Some((5, CHUNK + 4)));
        assert_eq!(parse_range("bytes=18446744073709551615-", 1000), None);
        assert_eq!(parse_range("bytes=2000-", 1000), None);
        assert_eq!(parse_range("items=0-1", 1000), None);
    }

    #[test]
    fn only_the_app_may_read_across_origins() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.mp3");
        std::fs::write(&file, b"0123456789").unwrap();
        let server = MediaServer::default();
        server.allow(&file);
        let uri = format!("http://media.localhost/{}", file.display().to_string().replace('\\', "%5C").replace(':', "%3A").replace(' ', "%20"));
        let get = |origin: &str| server.respond(&Request::builder().uri(&uri).header(header::ORIGIN, origin).body(Vec::new()).unwrap());
        assert_eq!(get("http://tauri.localhost").headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "http://tauri.localhost");
        assert!(get("null").headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
        assert!(get("http://preview.localhost").headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
    }

    #[test]
    fn serves_allowed_files_only() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.mp4");
        std::fs::write(&file, b"0123456789").unwrap();
        let server = MediaServer::default();
        let url = format!("http://media.localhost/{}", file.display().to_string().replace('\\', "%5C").replace(':', "%3A").replace(' ', "%20"));
        let request = |range: Option<&str>| {
            let mut b = Request::builder().uri(&url);
            if let Some(r) = range {
                b = b.header(header::RANGE, r);
            }
            b.body(Vec::new()).unwrap()
        };
        assert_eq!(server.respond(&request(None)).status(), StatusCode::FORBIDDEN);
        server.allow(&file);
        let whole = server.respond(&request(None));
        assert_eq!(whole.status(), StatusCode::OK);
        assert_eq!(whole.body(), b"0123456789");
        let part = server.respond(&request(Some("bytes=2-4")));
        assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(part.body(), b"234");
        assert_eq!(part.headers()[header::CONTENT_RANGE], "bytes 2-4/10");
    }
}

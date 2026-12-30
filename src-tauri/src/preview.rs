//! Live preview of HTML files: the `preview` URL scheme
//! (`http://preview.localhost/<id>/<file>` on Windows,
//! `preview://localhost/<id>/<file>` elsewhere) serves the editor's current,
//! possibly unsaved, text of a page and the files of the page's folder, so
//! relative styles, scripts and pictures work. Nothing outside that folder
//! is served. The page runs in a sandboxed frame without access to the app.
//! Pages of extensions (ids starting with `webview-`) come through here too.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::http::{header, Request, Response, StatusCode};
use crate::util::Locked;

struct Page {
    /// Nothing when its folder cannot be found: then no other files are served.
    root: Option<PathBuf>,
    name: String,
    html: String,
}

#[derive(Default)]
pub struct PreviewServer {
    pages: Mutex<HashMap<String, Page>>,
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(code).body(Vec::new()).unwrap()
}

impl PreviewServer {
    /// Shows `html` as the page `file` (its folder serves the rest) under `id`.
    pub fn set(&self, id: &str, file: &Path, html: String) {
        let root = file.parent().and_then(|folder| std::fs::canonicalize(folder).ok());
        let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "index.html".into());
        self.pages.locked().insert(id.to_string(), Page { root, name, html });
    }

    pub fn remove(&self, id: &str) {
        self.pages.locked().remove(id);
    }

    pub fn respond(&self, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
        let mut segments = request.uri().path().trim_start_matches('/').split('/');
        let id = segments.next().unwrap_or_default().to_string();
        let mut parts = Vec::new();
        for segment in segments {
            match crate::commands::images::percent_decode(segment) {
                Ok(s) if s == ".." || s.contains(['/', '\\']) => return status(StatusCode::FORBIDDEN),
                Ok(s) if s.is_empty() || s == "." => {}
                Ok(s) => parts.push(s),
                Err(_) => return status(StatusCode::BAD_REQUEST),
            }
        }
        let pages = self.pages.locked();
        let Some(page) = pages.get(&id) else { return status(StatusCode::NOT_FOUND) };
        let relative = parts.join("/");
        if relative.is_empty() || relative == page.name {
            return Response::builder()
                .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
                .header(header::CACHE_CONTROL, "no-store")
                .body(page.html.clone().into_bytes())
                .unwrap();
        }
        let Some(root) = page.root.clone() else { return status(StatusCode::NOT_FOUND) };
        let path = parts.iter().fold(root.clone(), |p, s| p.join(s));
        drop(pages);
        // Links out of the folder (symbolic links included) are refused.
        match std::fs::canonicalize(&path) {
            Ok(real) if real.starts_with(&root) && real.is_file() => {
                let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_string);
                let mut response = crate::media::serve(&real, range.as_deref()).unwrap_or_else(|_| status(StatusCode::NOT_FOUND));
                // A sandboxed frame has no origin of its own, so its module
                // scripts and fonts count as another site's. The id is random.
                if id.starts_with("webview-") {
                    response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, header::HeaderValue::from_static("*"));
                }
                response
            }
            Ok(_) => status(StatusCode::FORBIDDEN),
            Err(_) => status(StatusCode::NOT_FOUND),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(server: &PreviewServer, path: &str) -> Response<Vec<u8>> {
        server.respond(&Request::builder().uri(format!("http://preview.localhost/{path}")).body(Vec::new()).unwrap())
    }

    #[test]
    fn serves_the_live_page_and_its_folder_only() {
        let dir = tempfile::tempdir().unwrap();
        let site = dir.path().join("site");
        std::fs::create_dir(&site).unwrap();
        std::fs::write(site.join("style.css"), b"body{}").unwrap();
        std::fs::write(dir.path().join("secret.txt"), b"no").unwrap();
        let server = PreviewServer::default();
        server.set("p1", &site.join("index.html"), "<h1>live</h1>".into());
        assert_eq!(get(&server, "p1/index.html").body(), b"<h1>live</h1>");
        assert_eq!(get(&server, "p1/").body(), b"<h1>live</h1>");
        let css = get(&server, "p1/style.css");
        assert_eq!(css.body(), b"body{}");
        assert_eq!(css.headers()[header::CONTENT_TYPE], "text/css; charset=utf-8");
        assert_eq!(get(&server, "p1/../secret.txt").status(), StatusCode::FORBIDDEN);
        assert_eq!(get(&server, "p1/%2E%2E/secret.txt").status(), StatusCode::FORBIDDEN);
        assert_eq!(get(&server, "p1/..%5Csecret.txt").status(), StatusCode::FORBIDDEN);
        assert_eq!(get(&server, "p2/index.html").status(), StatusCode::NOT_FOUND);
        // Without a folder there is only the page itself.
        server.set("p3", Path::new("index.html"), "<h1>alone</h1>".into());
        assert_eq!(get(&server, "p3/index.html").status(), StatusCode::OK);
        assert_eq!(get(&server, "p3/Cargo.toml").status(), StatusCode::NOT_FOUND);
        assert!(!css.headers().contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN));
        server.set("webview-1", &site.join("page.html"), String::new());
        assert_eq!(get(&server, "webview-1/style.css").headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
        server.remove("p1");
        assert_eq!(get(&server, "p1/index.html").status(), StatusCode::NOT_FOUND);
    }
}

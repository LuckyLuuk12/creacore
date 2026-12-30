//! What guests of a Live Share session can reach (docs/decisions/0073): one
//! folder, or one file in it, without the names the host keeps to itself.
//! The app's page asks on behalf of a guest and decides what the guest may
//! change; here is made sure that nothing outside the folder is touched,
//! whatever it asks. It builds on the checks for paired devices (`fs_api`).

use std::path::Path;

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};

use super::config::Share;
use super::fs_api::{self, Scope};
use crate::error::{AppError, AppResult};

const SHARE: &str = "live";

/// What the host shares.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shared {
    root: String,
    /// The only file in it that is shared.
    only: Option<String>,
    /// Names guests do not get to see, with `*` for any text.
    hidden: Vec<String>,
}

#[derive(Deserialize)]
#[serde(tag = "method", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Request {
    List { path: String, show_hidden: bool },
    Stat { path: String },
    Read { path: String, offset: u64, length: u64 },
    /// Pieces of a file that is not there yet.
    Write { path: String, data: String, first: bool, last: bool },
    /// Whether this can be created, renamed or deleted, or is there to be changed.
    Check { path: String },
}

/// `*` stands for any text; capitals make no difference.
pub fn matches(pattern: &str, name: &str) -> bool {
    let (pattern, name) = (pattern.trim().to_lowercase(), name.to_lowercase());
    if pattern.is_empty() {
        return false;
    }
    let parts: Vec<&str> = pattern.split('*').collect();
    let Some(mut rest) = name.strip_prefix(parts[0]) else { return false };
    if parts.len() == 1 {
        return rest.is_empty();
    }
    for part in &parts[1..parts.len() - 1] {
        let Some(at) = rest.find(part) else { return false };
        rest = &rest[at + part.len()..];
    }
    rest.ends_with(parts[parts.len() - 1])
}

impl Shared {
    fn scope(&self, protected: Vec<std::path::PathBuf>) -> Scope {
        Scope { shares: vec![Share { name: SHARE.into(), path: self.root.clone() }], protected }
    }

    fn hides(&self, name: &str) -> bool {
        // Git's own folder can hold passwords, and settings that run programs.
        name.eq_ignore_ascii_case(".git") || name.to_lowercase().ends_with(".creacore-part") || self.hidden.iter().any(|p| matches(p, name))
    }

    /// Whether a path as asked for is one that is shared.
    fn check(&self, rel: &str) -> AppResult<()> {
        let parts: Vec<&str> = rel.split('/').filter(|p| !p.is_empty()).collect();
        if parts.iter().any(|p| self.hides(p)) {
            return Err(AppError::InvalidArgument("not allowed: the host does not share this".into()));
        }
        match &self.only {
            Some(only) if !parts.is_empty() && parts != [only.as_str()] => Err(AppError::InvalidArgument("not allowed: the host shares one file".into())),
            _ => Ok(()),
        }
    }

    /// The same for where a path really leads: a link or a short name could stand for something hidden.
    fn check_real(&self, real: &Path) -> AppResult<()> {
        let root = std::fs::canonicalize(&self.root)?;
        let rel = real.strip_prefix(&root).map_err(|_| AppError::InvalidArgument("not allowed: a path outside the shared folder".into()))?;
        self.check(&rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/"))
    }

    pub fn run(&self, protected: Vec<std::path::PathBuf>, request: Request) -> AppResult<Value> {
        let scope = self.scope(protected);
        let (Request::List { path, .. } | Request::Stat { path } | Request::Read { path, .. } | Request::Write { path, .. } | Request::Check { path }) = &request;
        self.check(path)?;
        match &request {
            Request::Write { .. } | Request::Check { .. } => {
                if self.only.is_some() && matches!(request, Request::Write { .. }) {
                    return Err(AppError::InvalidArgument("not allowed: the host shares one file".into()));
                }
                self.check_real(&fs_api::resolve_new(&scope, SHARE, path)?)?;
            }
            _ => match fs_api::resolve_existing(&scope, SHARE, path) {
                Ok(real) => self.check_real(&real)?,
                Err(AppError::NotFound(_)) if matches!(request, Request::Stat { .. }) => return Ok(Value::Null),
                Err(e) => return Err(e),
            },
        }
        Ok(match &request {
            Request::List { path, show_hidden } => {
                let mut entries = fs_api::list(&scope, SHARE, path, *show_hidden || self.only.is_some())?;
                entries.retain(|e| !self.hides(&e.name) && self.only.as_ref().is_none_or(|only| *only == e.name));
                json!(entries)
            }
            Request::Stat { path } => json!(fs_api::stat(&scope, SHARE, path)?),
            Request::Read { path, offset, length } => json!({ "data": STANDARD.encode(fs_api::read(&scope, SHARE, path, *offset, *length)?) }),
            Request::Write { path, data, first, last } => {
                // Files that are there are changed through the text that everybody edits, not replaced.
                if fs_api::stat(&scope, SHARE, path)?.is_some() {
                    return Err(AppError::Command("a file with that name is there already".into()));
                }
                let data = STANDARD.decode(data).map_err(|_| AppError::InvalidArgument("bad data".into()))?;
                fs_api::write(&scope, SHARE, path, &data, *first, *last)?;
                Value::Null
            }
            // Its own name, with the capitals it has on disk: one file is one text to edit together.
            Request::Check { path } => match fs_api::resolve_existing(&scope, SHARE, path) {
                Ok(real) => {
                    let root = std::fs::canonicalize(&self.root)?;
                    json!(real.strip_prefix(&root).unwrap_or(&real).components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
                }
                Err(_) => Value::Null,
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (path, text) in [("a.txt", "a"), (".env", "SECRET"), (".env.local", "SECRET"), ("sub/b.txt", "b"), ("sub/id_rsa", "KEY"), (".git/config", "token")] {
            let path = dir.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        dir
    }

    fn shared(dir: &tempfile::TempDir, only: Option<&str>) -> Shared {
        Shared { root: dir.path().to_string_lossy().into_owned(), only: only.map(Into::into), hidden: vec![".env*".into(), "id_rsa*".into()] }
    }

    fn read(shared: &Shared, path: &str) -> AppResult<Value> {
        shared.run(Vec::new(), Request::Read { path: path.into(), offset: 0, length: 100 })
    }

    fn write(shared: &Shared, path: &str) -> AppResult<Value> {
        shared.run(Vec::new(), Request::Write { path: path.into(), data: "eA==".into(), first: true, last: true })
    }

    fn names(shared: &Shared, path: &str) -> Vec<String> {
        let list = shared.run(Vec::new(), Request::List { path: path.into(), show_hidden: true }).unwrap();
        let mut names: Vec<String> = list.as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap().to_string()).collect();
        names.sort();
        names
    }

    #[test]
    fn patterns() {
        for (pattern, name, fits) in [(".env*", ".env.local", true), (".env", ".env.local", false), ("*.PEM", "my.pem", true), ("a*b*c", "a1b2c", true), ("a*b*c", "a1c", false), ("ab*ba", "aba", false), ("", "x", false), ("*", "x", true)] {
            assert_eq!(matches(pattern, name), fits, "{pattern} {name}");
        }
    }

    #[test]
    fn keeps_secrets_out_of_reach() {
        let dir = folder();
        let shared = shared(&dir, None);
        assert_eq!(names(&shared, ""), ["a.txt", "sub"]);
        assert_eq!(names(&shared, "sub"), ["b.txt"]);
        assert!(read(&shared, "sub/b.txt").is_ok());
        for path in [".env", ".ENV", ".env.local", "sub/id_rsa", ".git/config", ".GIT/config", "../a.txt", "sub/../.env", "a.txt:stream"] {
            assert!(read(&shared, path).is_err(), "{path}");
            assert!(write(&shared, path).is_err(), "{path}");
            assert!(shared.run(Vec::new(), Request::Check { path: path.into() }).is_err(), "{path}");
        }
        assert!(write(&shared, ".git").is_err());
        assert!(shared.run(Vec::new(), Request::Check { path: "".into() }).is_err());
        assert_eq!(shared.run(Vec::new(), Request::Check { path: "sub//b.txt".into() }).unwrap(), "sub/b.txt");
        assert_eq!(shared.run(Vec::new(), Request::Check { path: "sub/new.txt".into() }).unwrap(), Value::Null);
    }

    #[test]
    fn makes_new_files_only() {
        let dir = folder();
        let shared = shared(&dir, None);
        assert!(write(&shared, "a.txt").is_err());
        assert!(write(&shared, "new.txt").is_ok());
        assert_eq!(std::fs::read(dir.path().join("new.txt")).unwrap(), b"x");
    }

    #[test]
    fn one_file() {
        let dir = folder();
        let shared = shared(&dir, Some("a.txt"));
        assert_eq!(names(&shared, ""), ["a.txt"]);
        assert!(read(&shared, "a.txt").is_ok());
        assert!(shared.run(Vec::new(), Request::Check { path: "a.txt".into() }).is_ok());
        assert!(read(&shared, "sub/b.txt").is_err());
        assert!(shared.run(Vec::new(), Request::List { path: "sub".into(), show_hidden: true }).is_err());
        assert!(write(&shared, "new.txt").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn links_to_hidden_files() {
        let dir = folder();
        std::os::unix::fs::symlink(dir.path().join(".env"), dir.path().join("notes.txt")).unwrap();
        assert!(read(&shared(&dir, None), "notes.txt").is_err());
    }
}

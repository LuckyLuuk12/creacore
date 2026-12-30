//! Local persistence of application state (settings, workspace layouts, session).
//!
//! The store is a flat directory of JSON documents addressed by a validated key.
//! Contents are opaque strings: the frontend owns the schema and versioning of
//! each document, the backend only guarantees safe paths and atomic writes.
//! Project data is deliberately *not* stored here (see docs/architecture.md).

pub mod atomic;

use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};

pub use atomic::write_atomic;

/// Maximum size of a single state document. State documents are small
/// configuration files; anything larger indicates a bug in the caller.
const MAX_DOCUMENT_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct StateStore {
    root: PathBuf,
}

impl StateStore {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Reads a state document. Returns `Ok(None)` when it does not exist yet.
    pub fn read(&self, key: &str) -> AppResult<Option<String>> {
        let path = self.path_for(key)?;
        match std::fs::read_to_string(&path) {
            Ok(contents) => Ok(Some(contents)),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(err.into()),
        }
    }

    /// Atomically replaces a state document.
    pub fn write(&self, key: &str, contents: &str) -> AppResult<()> {
        if contents.len() > MAX_DOCUMENT_BYTES {
            return Err(AppError::InvalidArgument(format!(
                "state document '{key}' exceeds {MAX_DOCUMENT_BYTES} bytes"
            )));
        }
        let path = self.path_for(key)?;
        std::fs::create_dir_all(&self.root)?;
        write_atomic(&path, contents.as_bytes())?;
        Ok(())
    }

    /// Deletes a state document. Missing documents are not an error.
    pub fn delete(&self, key: &str) -> AppResult<()> {
        let path = self.path_for(key)?;
        match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err.into()),
        }
    }

    fn path_for(&self, key: &str) -> AppResult<PathBuf> {
        validate_key(key)?;
        Ok(self.root.join(format!("{key}.json")))
    }
}

/// Keys are restricted to a conservative character set so that a key can
/// never escape the store directory or name a reserved device on Windows.
pub fn validate_key(key: &str) -> AppResult<()> {
    let valid_chars = key
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.');
    let valid = !key.is_empty()
        && key.len() <= 64
        && valid_chars
        && !key.starts_with('.')
        && !key.contains("..")
        && !crate::util::is_device_name(key);
    if valid {
        Ok(())
    } else {
        Err(AppError::InvalidArgument(format!("invalid state key '{key}'")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store(name: &str) -> StateStore {
        let dir = std::env::temp_dir().join(format!(
            "creacore-test-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        StateStore::new(dir)
    }

    #[test]
    fn rejects_path_traversal_and_odd_keys() {
        for key in ["", "../x", "a/b", "a\\b", ".hidden", "a..b", "con:", "con", "NUL", "com1.x", &"x".repeat(65)] {
            assert!(validate_key(key).is_err(), "key {key:?} should be rejected");
        }
        for key in ["settings", "workspace-layouts", "session_v1", "a.b"] {
            assert!(validate_key(key).is_ok(), "key {key:?} should be accepted");
        }
    }

    #[test]
    fn read_missing_returns_none() {
        let store = temp_store("missing");
        assert_eq!(store.read("nothing").unwrap(), None);
    }

    #[test]
    fn write_then_read_roundtrip_and_overwrite() {
        let store = temp_store("roundtrip");
        store.write("settings", "{\"a\":1}").unwrap();
        assert_eq!(store.read("settings").unwrap().as_deref(), Some("{\"a\":1}"));
        store.write("settings", "{\"a\":2}").unwrap();
        assert_eq!(store.read("settings").unwrap().as_deref(), Some("{\"a\":2}"));
        store.delete("settings").unwrap();
        assert_eq!(store.read("settings").unwrap(), None);
        // No temporary files are left behind.
        let leftovers: Vec<_> = std::fs::read_dir(store.root()).unwrap().collect();
        assert!(leftovers.is_empty());
        let _ = std::fs::remove_dir_all(store.root());
    }
}

//! Small helpers that several parts use.

use std::path::Path;
use std::process::Command;
use std::sync::{Mutex, MutexGuard, PoisonError};

use crate::error::{AppError, AppResult};

/// The one way to take a lock (`clippy.toml` points here).
///
/// A panic while a lock is held marks it as poisoned. CreaCore goes on then:
/// its locks guard lists and settings that are whole between two statements,
/// and stopping would take the unsaved work of the person with it.
pub trait Locked<T> {
    fn locked(&self) -> MutexGuard<'_, T>;
}

impl<T> Locked<T> for Mutex<T> {
    #[allow(clippy::disallowed_methods, reason = "this is the place the others are pointed to")]
    fn locked(&self) -> MutexGuard<'_, T> {
        self.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Runs work that waits (files, programs, the network) off the threads that answer the page.
pub async fn blocking<T: Send + 'static>(work: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| AppError::Internal(e.to_string()))?
}

/// Starts a console program without a window of its own on Windows.
pub fn hide_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// Whether Windows keeps this file name for a device (`con`, `NUL.txt`, `com1`).
pub fn is_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.ends_with(|c: char| c.is_ascii_digit()))
}

/// Bytes that still fit where `path` is or will be; `None` when the system does not say.
pub fn free_space(path: &Path) -> Option<u64> {
    let folder = path.ancestors().find(|p| p.is_dir())?;
    crate::places::space(folder).1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_lock_works_after_a_panic() {
        let lock = Mutex::new(1);
        std::thread::scope(|s| {
            let failed = s.spawn(|| {
                let _held = lock.locked();
                panic!("on purpose");
            });
            assert!(failed.join().is_err());
        });
        *lock.locked() += 1;
        assert_eq!(*lock.locked(), 2);
    }

    #[test]
    fn device_names() {
        for name in ["con", "NUL.txt", "com1", "LPT9.tar.gz", "aux "] {
            assert!(is_device_name(name), "{name}");
        }
        for name in ["console", "com", "com10", "a.con", ""] {
            assert!(!is_device_name(name), "{name}");
        }
    }

    #[test]
    fn free_space_of_a_folder_to_come() {
        let dir = tempfile::tempdir().unwrap();
        assert!(free_space(&dir.path().join("a/b/c")).is_some_and(|free| free > 0));
    }
}

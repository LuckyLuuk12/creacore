//! Atomic file replacement.
//!
//! Writes go to a sibling temporary file which is flushed to disk and then
//! renamed over the target. A crash therefore leaves either the old or the new
//! contents, never a truncated file. `std::fs::rename` replaces an existing
//! target on all supported platforms (on Windows it uses
//! `MoveFileExW(MOVEFILE_REPLACE_EXISTING)`).
//!
//! A symbolic link stays a link: the file it points to is replaced. The new
//! file gets the permissions of the old one.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

static COUNTER: AtomicU64 = AtomicU64::new(0);

pub fn write_atomic(path: &Path, contents: &[u8]) -> io::Result<()> {
    replace_with(path, |tmp| {
        let mut file = File::create(tmp)?;
        file.write_all(contents)?;
        #[cfg(unix)]
        if let Ok(old) = fs::metadata(path) {
            let _ = file.set_permissions(old.permissions());
        }
        file.sync_all()
    })
}

/// Lets `make` write the new file at the path it is given, then puts that in
/// place of `path`.
pub fn replace_with(path: &Path, make: impl FnOnce(&Path) -> io::Result<()>) -> io::Result<()> {
    let target = match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()),
        _ => path.to_path_buf(),
    };
    let path = target.as_path();
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no parent"))?;
    if path.file_name().is_none() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"));
    }

    let unique = COUNTER.fetch_add(1, Ordering::Relaxed);
    // Without the file's own name: a long one would not leave room for more.
    let tmp = dir.join(format!(".creacore-{}-{}.tmp", std::process::id(), unique));

    let result = (|| {
        make(&tmp)?;
        replace(&tmp, path)
    })();

    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Renames, trying again for a moment: virus scanners and search indexers
/// hold files open just after they change, which Windows answers with
/// "access denied".
fn replace(from: &Path, to: &Path) -> io::Result<()> {
    let mut tries = 0;
    loop {
        match fs::rename(from, to) {
            Err(error) if cfg!(windows) && tries < 5 && error.kind() == io::ErrorKind::PermissionDenied && !fs::metadata(to).is_ok_and(|m| m.permissions().readonly() || m.is_dir()) => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(20 * tries));
            }
            result => return result,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_files_with_long_names_and_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(format!("{}.txt", "n".repeat(240)));
        write_atomic(&file, b"one").unwrap();
        write_atomic(&file, b"two").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn keeps_links_and_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let (file, link) = (dir.path().join("run.sh"), dir.path().join("link"));
        fs::write(&file, "one").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        std::os::unix::fs::symlink(&file, &link).unwrap();
        write_atomic(&link, b"two").unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o755);
    }
}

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
    put_with(path, make, replace)
}

/// As `replace_with`, but fails when there is something at `path` by the time it is made.
pub fn create_with(path: &Path, make: impl FnOnce(&Path) -> io::Result<()>) -> io::Result<()> {
    put_with(path, make, rename_new)
}

fn put_with(path: &Path, make: impl FnOnce(&Path) -> io::Result<()>, put: impl FnOnce(&Path, &Path) -> io::Result<()>) -> io::Result<()> {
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
        put(&tmp, path)
    })();

    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Tries again for a moment: virus scanners and search indexers hold files
/// open just after they change. Windows then answers "access denied" (5) for
/// the file that is replaced and "sharing violation" (32) for the new one.
fn patiently(rename: impl Fn() -> io::Result<()>, worth_it: impl Fn() -> bool) -> io::Result<()> {
    let mut tries = 0;
    loop {
        match rename() {
            Err(error) if cfg!(windows) && tries < 5 && matches!(error.raw_os_error(), Some(5 | 32)) && worth_it() => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(20 * tries));
            }
            result => return result,
        }
    }
}

/// Renames over what is there, trying again while another program holds one of the two.
pub fn replace(from: &Path, to: &Path) -> io::Result<()> {
    patiently(|| fs::rename(from, to), || !fs::metadata(to).is_ok_and(|m| m.permissions().readonly() || m.is_dir()))
}

/// Renames, and fails with `AlreadyExists` when something has the new name.
///
/// The system checks that itself, so nothing can come in between. Where a disk
/// or an old system cannot (FAT, some network folders, Android), it is looked up first.
pub fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    let rename = || match rename_exclusive(from, to) {
        Some(result) => result,
        None if fs::symlink_metadata(to).is_ok() => Err(io::ErrorKind::AlreadyExists.into()),
        None => fs::rename(from, to),
    };
    patiently(rename, || true)
}

/// Puts the folder `new` in the place of `folder`, which may not exist. The
/// old one stays until then, and comes back when this fails.
pub fn replace_folder(new: &Path, folder: &Path) -> io::Result<()> {
    let name = folder.file_name().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
    let old = folder.with_file_name(format!(".{}.old", name.to_string_lossy()));
    let _ = fs::remove_dir_all(&old);
    let replaces = folder.exists();
    if replaces {
        rename_new(folder, &old)?;
    }
    if let Err(error) = rename_new(new, folder) {
        if replaces {
            let _ = rename_new(&old, folder);
        }
        return Err(error);
    }
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

/// `None` when the system cannot do this here.
#[cfg(windows)]
fn rename_exclusive(from: &Path, to: &Path) -> Option<io::Result<()>> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{MoveFileExW, MOVE_FILE_FLAGS};

    let wide = |path: &Path| -> Vec<u16> { path.as_os_str().encode_wide().chain(Some(0)).collect() };
    let (from, to) = (wide(from), wide(to));
    // Longer paths need another spelling, which `fs::rename` takes care of; a zero would cut the name off.
    if [&from, &to].iter().any(|p| p.len() > 248 || p[..p.len() - 1].contains(&0)) {
        return None;
    }
    // SAFETY: both end with a zero and outlive the call.
    let moved = unsafe { MoveFileExW(PCWSTR(from.as_ptr()), PCWSTR(to.as_ptr()), MOVE_FILE_FLAGS(0)) };
    // From the code of Windows, so that the kind and the text are those of `fs::rename`.
    Some(moved.map_err(|e| io::Error::from_raw_os_error(e.code().0 & 0xFFFF)))
}

/// Android may end an app for a call that its version does not expect.
#[cfg(not(any(windows, target_os = "linux", target_vendor = "apple")))]
fn rename_exclusive(_from: &Path, _to: &Path) -> Option<io::Result<()>> {
    None
}

#[cfg(any(target_os = "linux", target_vendor = "apple"))]
fn rename_exclusive(from: &Path, to: &Path) -> Option<io::Result<()>> {
    use std::os::unix::ffi::OsStrExt;
    let name = |path: &Path| std::ffi::CString::new(path.as_os_str().as_bytes()).ok();
    let (from, to) = (name(from)?, name(to)?);
    // Not through the C library: an old one does not have it.
    #[cfg(target_os = "linux")]
    // SAFETY: both names end with a zero and outlive the call; the other arguments are numbers.
    let result = unsafe { libc::syscall(libc::SYS_renameat2, libc::AT_FDCWD, from.as_ptr(), libc::AT_FDCWD, to.as_ptr(), libc::RENAME_NOREPLACE) };
    #[cfg(target_vendor = "apple")]
    // SAFETY: both names end with a zero and outlive the call.
    let result = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
    if result == 0 {
        return Some(Ok(()));
    }
    let error = io::Error::last_os_error();
    match error.raw_os_error() {
        Some(libc::ENOSYS | libc::EINVAL | libc::ENOTSUP | libc::EPERM) => None,
        _ => Some(Err(error)),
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

    #[test]
    fn a_new_name_never_replaces() {
        let dir = tempfile::tempdir().unwrap();
        let path = |name: &str| dir.path().join(name);
        let long = "n".repeat(240);
        for (from, to) in [("a", "b"), ("c", long.as_str())] {
            let (from, to) = (path(from), path(to));
            fs::write(&from, "new").unwrap();
            fs::write(&to, "old").unwrap();
            assert_eq!(rename_new(&from, &to).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
            assert_eq!(fs::read(&to).unwrap(), b"old");
            fs::remove_file(&to).unwrap();
            rename_new(&from, &to).unwrap();
            assert!(!from.exists() && fs::read(&to).unwrap() == b"new");
        }
        // Folders too.
        fs::create_dir(path("one")).unwrap();
        fs::create_dir(path("two")).unwrap();
        assert!(rename_new(&path("one"), &path("two")).is_err());
        rename_new(&path("one"), &path("three")).unwrap();
        assert_eq!(rename_new(&path("gone"), &path("x")).unwrap_err().kind(), io::ErrorKind::NotFound);

        // Made while the file was being written.
        let made = create_with(&path("zip"), |tmp| {
            fs::write(path("zip"), "other")?;
            fs::write(tmp, "mine")
        });
        assert_eq!(made.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(path("zip")).unwrap(), b"other");
        assert!(!fs::read_dir(dir.path()).unwrap().flatten().any(|e| e.file_name().to_string_lossy().ends_with(".tmp")));
    }

    #[test]
    fn a_folder_is_replaced_or_stays() {
        let dir = tempfile::tempdir().unwrap();
        let (new, folder) = (dir.path().join("new"), dir.path().join("app"));
        for text in ["one", "two"] {
            fs::create_dir(&new).unwrap();
            fs::write(new.join("a"), text).unwrap();
            replace_folder(&new, &folder).unwrap();
            assert_eq!(fs::read_to_string(folder.join("a")).unwrap(), text);
        }
        assert!(replace_folder(&new, &folder).is_err());
        assert_eq!(fs::read_to_string(folder.join("a")).unwrap(), "two");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    /// As a virus scanner does with a file that was just written.
    #[cfg(windows)]
    #[test]
    fn waits_for_files_that_are_held_open() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("from"), dir.path().join("to"));
        let hold = |path: &Path| {
            // Others may read and write it, but not rename it.
            let file = fs::OpenOptions::new().read(true).share_mode(3).open(path).unwrap();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(60));
                drop(file);
            })
        };
        for held in [&from, &to] {
            fs::write(&from, "new").unwrap();
            fs::write(&to, "old").unwrap();
            let holder = hold(held);
            replace(&from, &to).unwrap();
            assert_eq!(fs::read(&to).unwrap(), b"new");
            holder.join().unwrap();
        }
        fs::remove_file(&to).unwrap();
        fs::write(&from, "new").unwrap();
        let holder = hold(&from);
        rename_new(&from, &to).unwrap();
        holder.join().unwrap();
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

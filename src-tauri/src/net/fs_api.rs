//! File operations another device may run here, confined to the shared
//! folders. A request names a shared folder and a path inside it
//! (`"Photos"`, `"2024/a.jpg"`); it never sees or names a path of this
//! system. Every path is checked after resolving links, so `..`, absolute
//! paths, drive letters and links pointing out of the folder are refused.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::config::Share;
use crate::error::{AppError, AppResult};

/// The most a single read returns; larger files are read in pieces.
pub const MAX_READ: u64 = 4 * 1024 * 1024;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: Option<u64>,
}

fn denied(what: &str) -> AppError {
    AppError::InvalidArgument(format!("not allowed: {what}"))
}

/// The parts of a path inside a shared folder, each a plain name.
fn components(rel: &str) -> AppResult<Vec<&str>> {
    let mut parts = Vec::new();
    for part in rel.split('/') {
        if part.is_empty() {
            continue;
        }
        // Windows drops trailing dots and spaces (". ." would mean ".."), and
        // device names such as "CON" are not files.
        if part.contains(['\\', ':', '\0']) || part.ends_with(['.', ' ']) || part.chars().any(char::is_control) || reserved(part) {
            return Err(denied("a path outside the shared folder"));
        }
        parts.push(part);
    }
    Ok(parts)
}

fn reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.as_bytes()[3].is_ascii_digit())
}

fn share_root(shares: &[Share], share: &str) -> AppResult<PathBuf> {
    let share = shares.iter().find(|s| s.name == share).ok_or_else(|| denied("that folder is not shared"))?;
    std::fs::canonicalize(&share.path).map_err(|_| AppError::Command(format!("the shared folder \"{}\" is not available", share.name)))
}

fn inside(root: &Path, path: &Path) -> AppResult<()> {
    if path.starts_with(root) { Ok(()) } else { Err(denied("a path outside the shared folder")) }
}

/// An existing file or folder in a shared folder, with links resolved.
pub fn resolve_existing(shares: &[Share], share: &str, rel: &str) -> AppResult<PathBuf> {
    let root = share_root(shares, share)?;
    let mut path = root.clone();
    for part in components(rel)? {
        path.push(part);
    }
    let real = std::fs::canonicalize(&path).map_err(|_| AppError::Command("no such file or folder".into()))?;
    inside(&root, &real)?;
    Ok(real)
}

/// A path to create or replace: its folder must exist inside the shared
/// folder, and an existing entry there must not lead out of it.
pub fn resolve_new(shares: &[Share], share: &str, rel: &str) -> AppResult<PathBuf> {
    let root = share_root(shares, share)?;
    let parts = components(rel)?;
    let (name, folders) = parts.split_last().ok_or_else(|| denied("changing the shared folder itself"))?;
    let mut parent = root.clone();
    for part in folders {
        parent.push(part);
    }
    let parent = std::fs::canonicalize(&parent).map_err(|_| AppError::Command("the folder does not exist".into()))?;
    inside(&root, &parent)?;
    let path = parent.join(name);
    if let Ok(meta) = std::fs::symlink_metadata(&path) {
        if meta.file_type().is_symlink() {
            return Err(denied("replacing a link"));
        }
    }
    Ok(path)
}

fn entry(name: String, meta: &std::fs::Metadata) -> RemoteEntry {
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64);
    RemoteEntry { name, is_dir: meta.is_dir(), size: if meta.is_dir() { 0 } else { meta.len() }, modified }
}

pub fn list(shares: &[Share], share: &str, rel: &str, show_hidden: bool) -> AppResult<Vec<RemoteEntry>> {
    let dir = resolve_existing(shares, share, rel)?;
    let mut out = Vec::new();
    for child in std::fs::read_dir(&dir)? {
        let Ok(child) = child else { continue };
        let name = child.file_name().to_string_lossy().into_owned();
        if !show_hidden && name.starts_with('.') {
            continue;
        }
        // Following links here only describes them; opening one is checked again.
        if let Ok(meta) = std::fs::metadata(child.path()) {
            out.push(entry(name, &meta));
        }
    }
    Ok(out)
}

pub fn stat(shares: &[Share], share: &str, rel: &str) -> AppResult<Option<RemoteEntry>> {
    match resolve_existing(shares, share, rel) {
        Ok(path) => {
            let meta = std::fs::metadata(&path)?;
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| share.to_string());
            Ok(Some(entry(name, &meta)))
        }
        Err(AppError::Command(_)) => Ok(None),
        Err(e) => Err(e),
    }
}

pub fn read(shares: &[Share], share: &str, rel: &str, offset: u64, length: u64) -> AppResult<Vec<u8>> {
    let path = resolve_existing(shares, share, rel)?;
    let mut file = std::fs::File::open(&path)?;
    file.seek(SeekFrom::Start(offset))?;
    let mut out = Vec::new();
    file.take(length.min(MAX_READ)).read_to_end(&mut out)?;
    Ok(out)
}

fn part_file(path: &Path) -> PathBuf {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    path.with_file_name(format!(".{name}.creacore-part"))
}

/// Writes a file in pieces: `first` starts it, `last` puts it in place. Until
/// then it is a hidden part file, so a broken connection leaves no half file.
pub fn write(shares: &[Share], share: &str, rel: &str, data: &[u8], first: bool, last: bool) -> AppResult<()> {
    let path = resolve_new(shares, share, rel)?;
    if path.is_dir() {
        return Err(AppError::Command("a folder has that name".into()));
    }
    let part = part_file(&path);
    let mut file = if first {
        std::fs::File::create(&part)?
    } else {
        std::fs::OpenOptions::new().append(true).open(&part).map_err(|_| AppError::Command("the upload was interrupted; start again".into()))?
    };
    file.write_all(data)?;
    if last {
        file.sync_all()?;
        drop(file);
        std::fs::rename(&part, &path)?;
    }
    Ok(())
}

pub fn mkdir(shares: &[Share], share: &str, rel: &str) -> AppResult<()> {
    let path = resolve_new(shares, share, rel)?;
    std::fs::create_dir(&path)?;
    Ok(())
}

pub fn rename(shares: &[Share], share: &str, from: &str, to: &str) -> AppResult<()> {
    let source = resolve_new(shares, share, from)?;
    if std::fs::symlink_metadata(&source).is_err() {
        return Err(AppError::Command("no such file or folder".into()));
    }
    let target = resolve_new(shares, share, to)?;
    if target.exists() {
        return Err(AppError::Command("an item with that name already exists".into()));
    }
    std::fs::rename(source, target)?;
    Ok(())
}

pub fn delete(shares: &[Share], share: &str, rels: &[String]) -> AppResult<()> {
    let mut paths = Vec::new();
    for rel in rels {
        // A link is removed itself, never what it points to.
        let path = resolve_new(shares, share, rel).or_else(|_| resolve_link(shares, share, rel))?;
        paths.push(path);
    }
    // Phones have no trash; computers move deleted files there, so they can be restored.
    crate::project::delete(&paths, cfg!(mobile))
}

fn resolve_link(shares: &[Share], share: &str, rel: &str) -> AppResult<PathBuf> {
    let root = share_root(shares, share)?;
    let parts = components(rel)?;
    let (name, folders) = parts.split_last().ok_or_else(|| denied("deleting the shared folder itself"))?;
    let mut parent = root.clone();
    for part in folders {
        parent.push(part);
    }
    let parent = std::fs::canonicalize(&parent)?;
    inside(&root, &parent)?;
    Ok(parent.join(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (tempfile::TempDir, tempfile::TempDir, Vec<Share>) {
        let shared = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir(shared.path().join("sub")).unwrap();
        std::fs::write(shared.path().join("sub/a.txt"), b"hello").unwrap();
        std::fs::write(outside.path().join("secret.txt"), b"secret").unwrap();
        let shares = vec![Share { name: "S".into(), path: shared.path().to_string_lossy().into_owned() }];
        (shared, outside, shares)
    }

    #[test]
    fn reads_inside_the_share() {
        let (_s, _o, shares) = setup();
        assert_eq!(read(&shares, "S", "sub/a.txt", 0, 100).unwrap(), b"hello");
        assert_eq!(read(&shares, "S", "/sub//a.txt", 1, 3).unwrap(), b"ell");
        let names: Vec<_> = list(&shares, "S", "", false).unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, ["sub"]);
    }

    #[test]
    fn refuses_paths_out_of_the_share() {
        let (_s, outside, shares) = setup();
        let abs = outside.path().join("secret.txt").to_string_lossy().into_owned();
        for rel in ["sub/. .", "nul.txt", "COM1", "../secret.txt", "sub/../../secret.txt", "..", abs.as_str(), "C:/Windows", "sub\\..\\..\\x"] {
            assert!(read(&shares, "S", rel, 0, 10).is_err(), "{rel}");
            assert!(write(&shares, "S", rel, b"x", true, true).is_err(), "{rel}");
        }
        assert!(read(&shares, "Other", "sub/a.txt", 0, 10).is_err());
        assert!(delete(&shares, "S", &["".into()]).is_err(), "the share itself");
    }

    #[cfg(unix)]
    #[test]
    fn refuses_links_out_of_the_share() {
        let (shared, outside, shares) = setup();
        std::os::unix::fs::symlink(outside.path(), shared.path().join("escape")).unwrap();
        assert!(read(&shares, "S", "escape/secret.txt", 0, 10).is_err());
        assert!(write(&shares, "S", "escape/new.txt", b"x", true, true).is_err());
        assert!(list(&shares, "S", "escape", false).is_err());
    }

    #[test]
    fn writes_in_pieces_and_renames() {
        let (shared, _o, shares) = setup();
        write(&shares, "S", "sub/b.txt", b"ab", true, false).unwrap();
        assert!(!shared.path().join("sub/b.txt").exists());
        write(&shares, "S", "sub/b.txt", b"cd", false, true).unwrap();
        assert_eq!(std::fs::read(shared.path().join("sub/b.txt")).unwrap(), b"abcd");
        mkdir(&shares, "S", "new").unwrap();
        rename(&shares, "S", "sub/b.txt", "new/c.txt").unwrap();
        assert!(shared.path().join("new/c.txt").exists());
    }
}

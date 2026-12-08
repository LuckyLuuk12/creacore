//! Browsing zip-based archives (.zip, .jar, ...) as read-only folders.
//!
//! A path inside an archive is the archive's path followed by the entry's
//! path: `C:\work\lib.jar/com/example/Main.java`. Each lookup reads the
//! archive's central directory again; that is fast for archives people
//! browse by hand and keeps no state between calls. Archives inside
//! archives are not opened.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};

use zip::ZipArchive;

use super::Entry;
use crate::error::{AppError, AppResult};

/// Largest entry that is read into memory.
const MAX_ENTRY: u64 = 256 * 1024 * 1024;

/// Extensions of zip-based formats (lowercase, without dot).
pub fn is_archive_name(name: &str, extensions: &[String]) -> bool {
    let lower = name.to_ascii_lowercase();
    lower
        .rsplit_once('.')
        .is_some_and(|(stem, ext)| !stem.is_empty() && extensions.iter().any(|e| e.eq_ignore_ascii_case(ext)))
}

/// Splits a path that points into an archive into the archive file and the
/// entry path (with `/`, no leading or trailing slash; empty for the root).
/// Returns `None` for ordinary paths, including the archive file itself.
pub fn split(path: &Path) -> Option<(PathBuf, String)> {
    if path.exists() {
        return None;
    }
    let mut current = path;
    while let Some(parent) = current.parent() {
        if parent.as_os_str().is_empty() {
            break;
        }
        if parent.is_file() {
            let inner = path.strip_prefix(parent).ok()?;
            let inner = inner.to_string_lossy().replace('\\', "/").trim_matches('/').to_string();
            return Some((parent.to_path_buf(), inner));
        }
        if parent.exists() {
            break;
        }
        current = parent;
    }
    None
}

/// The archive file and entry path for `path`, when `path` is an archive
/// file (entry path empty) or lies inside one.
pub fn locate(path: &Path) -> Option<(PathBuf, String)> {
    if path.is_file() {
        return Some((path.to_path_buf(), String::new()));
    }
    split(path)
}

fn open(archive: &Path) -> AppResult<ZipArchive<BufReader<File>>> {
    let file = File::open(archive)?;
    ZipArchive::new(BufReader::new(file)).map_err(|e| AppError::InvalidArgument(format!("{} is not a readable archive: {e}", archive.display())))
}

fn millis(time: Option<zip::DateTime>) -> Option<u64> {
    // Zip times are local wall-clock times without a zone; treat them as UTC.
    let t = time?;
    let (y, m, d) = (i64::from(t.year()), i64::from(t.month()), i64::from(t.day()));
    if !(1..=12).contains(&m) || d < 1 {
        return None;
    }
    // Days since 1970-01-01 (proleptic Gregorian, "days from civil").
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + i64::from(t.hour()) * 3600 + i64::from(t.minute()) * 60 + i64::from(t.second());
    u64::try_from(secs).ok().map(|s| s * 1000)
}

struct Node {
    is_dir: bool,
    size: u64,
    modified: Option<u64>,
}

/// Lists the entries directly under `inner` ("" for the archive root).
/// Folders that only exist implicitly (as a prefix of file names) are
/// included. `visible` filters by name.
pub fn list(archive: &Path, inner: &str, visible: impl Fn(&str) -> bool) -> AppResult<Vec<Entry>> {
    let mut zip = open(archive)?;
    let prefix = if inner.is_empty() { String::new() } else { format!("{inner}/") };
    let mut children: BTreeMap<String, Node> = BTreeMap::new();
    for i in 0..zip.len() {
        let Ok(file) = zip.by_index_raw(i) else { continue };
        let name = file.name().replace('\\', "/");
        let Some(rest) = name.strip_prefix(&prefix) else { continue };
        let rest = rest.trim_start_matches('/');
        if rest.is_empty() {
            continue;
        }
        let (child, deeper) = match rest.split_once('/') {
            Some((child, tail)) => (child, !tail.is_empty() || file.is_dir()),
            None => (rest, file.is_dir()),
        };
        let node = children.entry(child.to_string()).or_insert(Node { is_dir: deeper, size: 0, modified: None });
        node.is_dir |= deeper;
        if !deeper && !file.is_dir() {
            node.size = file.size();
            node.modified = millis(file.last_modified());
        }
    }
    let base = archive.display().to_string();
    Ok(children
        .into_iter()
        .filter(|(name, _)| visible(name))
        .map(|(name, node)| Entry {
            path: if inner.is_empty() { format!("{base}/{name}") } else { format!("{base}/{inner}/{name}") },
            name,
            is_dir: node.is_dir,
            is_symlink: false,
            size: node.size,
            modified: node.modified,
            empty: false,
            only_child: None,
            archive: false,
        })
        .collect())
}

/// Describes one entry inside an archive (`None` when it does not exist).
pub fn stat(archive: &Path, inner: &str) -> AppResult<Option<Entry>> {
    let (parent, name) = match inner.rsplit_once('/') {
        Some((parent, name)) => (parent, name),
        None => ("", inner),
    };
    Ok(list(archive, parent, |n| n == name)?.into_iter().next())
}

/// Reads one file from an archive.
pub fn read(archive: &Path, inner: &str) -> AppResult<Vec<u8>> {
    let mut zip = open(archive)?;
    let mut file = zip
        .by_name(inner)
        .map_err(|_| AppError::Io(std::io::Error::new(std::io::ErrorKind::NotFound, format!("{inner} is not in {}", archive.display()))))?;
    if file.size() > MAX_ENTRY {
        return Err(AppError::InvalidArgument(format!("{inner} is too large to open ({} bytes)", file.size())));
    }
    let mut bytes = Vec::with_capacity(file.size() as usize);
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// Reads a file from disk, or from an archive when the path points into one.
pub fn read_path(path: &Path) -> AppResult<Vec<u8>> {
    match split(path) {
        Some((archive, inner)) => read(&archive, &inner),
        None => Ok(std::fs::read(path)?),
    }
}

/// Size of a file on disk or inside an archive.
pub fn size_of(path: &Path) -> AppResult<u64> {
    match split(path) {
        Some((archive, inner)) => stat(&archive, &inner)?
            .map(|e| e.size)
            .ok_or_else(|| AppError::Io(std::io::Error::new(std::io::ErrorKind::NotFound, path.display().to_string()))),
        None => Ok(std::fs::metadata(path)?.len()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn sample(dir: &Path) -> PathBuf {
        let path = dir.join("lib.jar");
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        let options = SimpleFileOptions::default();
        zip.start_file("META-INF/MANIFEST.MF", options).unwrap();
        zip.write_all(b"Manifest-Version: 1.0\n").unwrap();
        zip.start_file("com/example/Main.java", options).unwrap();
        zip.write_all(b"class Main {}").unwrap();
        zip.add_directory("empty/", options).unwrap();
        zip.start_file("readme.txt", options).unwrap();
        zip.write_all(b"hello").unwrap();
        zip.finish().unwrap();
        path
    }

    #[test]
    fn lists_reads_and_resolves_paths() {
        let dir = tempfile::tempdir().unwrap();
        let jar = sample(dir.path());

        let root = list(&jar, "", |_| true).unwrap();
        let names: Vec<_> = root.iter().map(|e| (e.name.as_str(), e.is_dir)).collect();
        assert_eq!(names, [("META-INF", true), ("com", true), ("empty", true), ("readme.txt", false)]);
        assert_eq!(root[3].size, 5);

        let nested = list(&jar, "com/example", |_| true).unwrap();
        assert_eq!(nested.len(), 1);
        assert_eq!(nested[0].name, "Main.java");

        let inner_path = PathBuf::from(&nested[0].path);
        assert_eq!(split(&inner_path), Some((jar.clone(), "com/example/Main.java".to_string())));
        assert_eq!(read_path(&inner_path).unwrap(), b"class Main {}");
        assert_eq!(size_of(&inner_path).unwrap(), 13);
        assert!(split(&jar).is_none());
        assert_eq!(locate(&jar), Some((jar.clone(), String::new())));
        assert!(stat(&jar, "missing.txt").unwrap().is_none());

        assert!(is_archive_name("lib.JAR", &["jar".into()]));
        assert!(!is_archive_name(".jar", &["jar".into()]));
    }
}

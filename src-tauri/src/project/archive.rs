//! Browsing archives (.zip, .jar, .tar.gz, .7z, ...) as folders, and changing
//! what is in zip files. `unpack` reads the kinds that are no zip.
//!
//! A path inside an archive is the archive's path followed by the entry's
//! path: `C:\work\lib.jar/com/example/Main.java`. Each lookup reads the
//! archive's central directory again; that is fast for archives people
//! browse by hand and keeps no state between calls. Archives inside
//! archives are not opened.

use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use super::{unpack, Entry};
use crate::error::{AppError, AppResult, AtPath};
use crate::util::Locked;

/// Largest entry that is read into memory.
const MAX_ENTRY: u64 = 256 * 1024 * 1024;

/// Extensions of zip-based formats (lowercase, without dot).
pub fn is_archive_name(name: &str, extensions: &[String]) -> bool {
    let lower = name.to_ascii_lowercase();
    // Also of two parts, such as `tar.gz`.
    extensions
        .iter()
        .any(|e| !e.is_empty() && lower.strip_suffix(&e.to_ascii_lowercase()).and_then(|rest| rest.strip_suffix('.')).is_some_and(|stem| !stem.is_empty()))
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
    let prefix = if inner.is_empty() { String::new() } else { format!("{inner}/") };
    let mut children: BTreeMap<String, Node> = BTreeMap::new();
    let mut add = |name: &str, is_dir: bool, size: u64, modified: Option<u64>| {
        let Some(rest) = name.strip_prefix(&prefix) else { return };
        let rest = rest.trim_start_matches('/');
        if rest.is_empty() {
            return;
        }
        let (child, deeper) = match rest.split_once('/') {
            Some((child, tail)) => (child, !tail.is_empty() || is_dir),
            None => (rest, is_dir),
        };
        let node = children.entry(child.to_string()).or_insert(Node { is_dir: deeper, size: 0, modified: None });
        node.is_dir |= deeper;
        if !deeper && !is_dir {
            node.size = size;
            node.modified = modified;
        }
    };
    if unpack::handles(archive) {
        for item in &unpack::open(archive)?.items {
            add(&item.name, item.is_dir, item.size, item.modified);
        }
    } else {
        let mut zip = open(archive)?;
        for i in 0..zip.len() {
            // Raw: only the names and sizes, which also works for encrypted entries.
            let Ok(file) = zip.by_index_raw(i) else { continue };
            let Ok(name) = file.name().map(|n| n.replace('\\', "/")) else { continue };
            add(&name, file.is_dir(), file.size(), millis(file.last_modified()));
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
    let mut bytes = Vec::new();
    with_file(archive, inner, |size, file| {
        if size > MAX_ENTRY {
            return Err(AppError::InvalidArgument(format!("{inner} is too large to open ({size} bytes)")));
        }
        // The size in the archive can lie.
        file.take(MAX_ENTRY + 1).read_to_end(&mut bytes)?;
        Ok(())
    })?;
    if bytes.len() as u64 > MAX_ENTRY {
        return Err(AppError::InvalidArgument(format!("{inner} is too large to open")));
    }
    Ok(bytes)
}

fn missing(archive: &Path, inner: &str) -> AppError {
    AppError::NotFound(format!("{inner} is not in {}", archive.display()))
}

/// Gives the size and contents of one file.
fn with_file(archive: &Path, inner: &str, read: impl FnOnce(u64, &mut dyn Read) -> AppResult<()>) -> AppResult<()> {
    if unpack::handles(archive) {
        let unpacked = unpack::open(archive)?;
        let item = unpacked.find(inner).ok_or_else(|| missing(archive, inner))?;
        return read(item.size, &mut unpacked.reader(item)?);
    }
    let mut zip = open(archive)?;
    let index = zip.index_for_name(inner).or_else(|| (0..zip.len()).find(|i| zip.name_for_index(*i).is_some_and(|n| n.is_ok_and(|n| normal(&n) == inner))));
    let mut file = zip.by_index(index.ok_or_else(|| missing(archive, inner))?).map_err(|e| AppError::InvalidArgument(format!("{inner} cannot be read: {e}")))?;
    read(file.size(), &mut file)
}

fn normal(name: &str) -> String {
    name.replace('\\', "/").trim_matches('/').to_string()
}

/// `path` as a place in an archive; nothing for files and folders that exist.
pub fn inside(path: &Path) -> Option<(PathBuf, String)> {
    split(path).filter(|(_, inner)| !inner.is_empty())
}

// ---- unpacking ---------------------------------------------------------------

/// A name from an archive as a path below a folder: never outside it, and one the system takes.
fn safe_path(name: &str) -> Option<PathBuf> {
    let mut path = PathBuf::new();
    for part in name.split(['/', '\\']).filter(|p| !p.is_empty() && *p != ".") {
        if part == ".." {
            return None;
        }
        #[cfg(windows)]
        let part = {
            // Also `C:` and other streams of a file (`a:b`), and names Windows keeps for devices.
            let clean: String = part.chars().map(|c| if c < ' ' || "<>:\"|?*".contains(c) { '_' } else { c }).collect();
            let clean = clean.trim_end_matches(['.', ' ']).to_string();
            if clean.is_empty() || crate::util::is_device_name(&clean) { format!("_{clean}") } else { clean }
        };
        path.push(part);
    }
    (!path.as_os_str().is_empty()).then_some(path)
}

/// What happens with something that cannot be copied as it is: a link, or a
/// name that this system does not take.
#[derive(Clone, Copy, PartialEq)]
pub enum Uncopyable {
    /// The rest is copied.
    LeaveOut,
    /// Nothing is: for a move, which deletes the original after it.
    Refuse,
}

pub fn not_moved(what: impl std::fmt::Display) -> AppError {
    AppError::Command(format!("{what} cannot be copied there, so nothing was moved"))
}

/// Unpacks everything into a new folder, which goes away again when that fails.
pub fn extract_all(archive: &Path, to: &Path) -> AppResult<()> {
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).at(parent)?;
    }
    // Made here, so that what is taken away again is ours.
    match std::fs::create_dir(to) {
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => return Err(AppError::InvalidArgument(format!("{} already exists", to.display()))),
        made => made.at(to)?,
    }
    extract(archive, "", to, Uncopyable::LeaveOut).inspect_err(|_| {
        let _ = std::fs::remove_dir_all(to);
    })
}

/// Copies a file or folder (`""`: everything) out of an archive to `to`,
/// which must not exist or be an empty folder.
pub fn extract(archive: &Path, inner: &str, to: &Path, uncopyable: Uncopyable) -> AppResult<()> {
    let prefix = if inner.is_empty() { String::new() } else { format!("{inner}/") };
    let mut found = inner.is_empty();
    // `None` for the file itself.
    let place = |name: &str| -> Option<Option<PathBuf>> {
        if name == inner {
            return Some(None);
        }
        name.strip_prefix(&prefix).and_then(safe_path).map(Some)
    };
    let refuse = uncopyable == Uncopyable::Refuse;
    // A name that leads out of the folder has no place.
    let refused = |name: &str| refuse && name.strip_prefix(&prefix).is_some_and(|rest| rest.split(['/', '\\']).any(|part| part == ".."));
    // A small archive can hold more than any disk. Each file gets the size it says and no more, and all of them have to fit.
    let mut room = crate::util::free_space(to).unwrap_or(u64::MAX);
    let mut fits = |size: u64| -> AppResult<()> {
        room = room.checked_sub(size).ok_or_else(|| AppError::Command("there is not enough space on this disk to unpack that".into()))?;
        Ok(())
    };
    // Where each file went, by its name in the archive.
    let mut written: HashMap<String, PathBuf> = HashMap::new();
    let mut write = |name: &str, is_dir: bool, size: u64, file: &mut dyn Read| -> AppResult<()> {
        let Some(rest) = place(name) else { return Ok(()) };
        found = true;
        let mut target = rest.map_or_else(|| to.to_path_buf(), |rest| to.join(rest));
        if is_dir {
            std::fs::create_dir_all(&target)?;
        } else {
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = loop {
                match File::create_new(&target) {
                    // Two names can become the same one here (`a:b` and `a_b`, `A` and `a`).
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                        if refuse {
                            return Err(not_moved(name));
                        }
                        // The same name once more is a newer version of the file, as in a tar that was added to.
                        if let Some(earlier) = written.get(name) {
                            target.clone_from(earlier);
                            break File::create(&target).at(&target)?;
                        }
                        target = super::unique_path(&target);
                    }
                    made => break made.at(&target)?,
                }
            };
            if !refuse {
                written.insert(name.to_string(), target.clone());
            }
            let copied = match std::io::copy(&mut file.take(size.saturating_add(1)), &mut out) {
                Ok(copied) if copied > size => Err(AppError::InvalidArgument(format!("{name} is larger than the archive says"))),
                copied => copied.at(&target),
            };
            if let Err(error) = copied {
                // Half a file looks like a whole one.
                drop(out);
                let _ = std::fs::remove_file(&target);
                return Err(error);
            }
        }
        Ok(())
    };
    if unpack::handles(archive) {
        let unpacked = unpack::open(archive)?;
        for item in unpacked.items.iter().filter(|item| place(&item.name).is_some()) {
            fits(item.size)?;
        }
        for item in &unpacked.items {
            if refused(&item.name) {
                return Err(not_moved(&item.name));
            }
            if place(&item.name).is_some() {
                write(&item.name, item.is_dir, item.size, &mut unpacked.reader(item)?)?;
            }
        }
    } else {
        let mut zip = open(archive)?;
        // Before the first file, so that nothing is left half unpacked.
        for i in 0..zip.len() {
            let Ok(file) = zip.by_index_raw(i) else { continue };
            if file.name().is_ok_and(|name| place(&normal(&name)).is_some()) {
                fits(file.size())?;
            }
        }
        for i in 0..zip.len() {
            let Some(Ok(name)) = zip.name_for_index(i).map(|n| n.map(|n| normal(&n))) else { continue };
            if refused(&name) {
                return Err(not_moved(name));
            }
            if place(&name).is_none() {
                continue;
            }
            let mut file = zip.by_index(i).map_err(|e| AppError::InvalidArgument(format!("{name} cannot be read: {e}")))?;
            // A link is written as a file with where it goes, never followed.
            let (is_dir, size) = (file.is_dir(), file.size());
            write(&name, is_dir, size, &mut file)?;
        }
    }
    if !found {
        return Err(missing(archive, inner));
    }
    if inner.is_empty() {
        std::fs::create_dir_all(to)?;
    }
    Ok(())
}

// ---- changing zip files --------------------------------------------------------

/// A change to a zip file. Names have `/` and none at the ends.
pub enum Change {
    Bytes(String, Vec<u8>),
    File(String, PathBuf),
    Folder(String),
    /// A file, or a folder with everything in it.
    Remove(String),
    Rename(String, String),
}

fn is_or_in(name: &str, folder: &str) -> bool {
    name == folder || name.strip_prefix(folder).is_some_and(|rest| rest.starts_with('/'))
}

/// Writes the zip anew with the changes, then puts it in place of the old
/// one. What does not change is copied as it is, without unpacking.
pub fn change(archive: &Path, changes: &[Change]) -> AppResult<()> {
    static ONE_AT_A_TIME: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = ONE_AT_A_TIME.locked();
    if unpack::handles(archive) {
        return Err(AppError::InvalidArgument("only zip files can be changed; extract this archive instead".into()));
    }
    let mut zip = open(archive)?;
    // Owns the old zip, so that it is closed when the new one takes its place: Windows wants that.
    crate::storage::atomic::replace_with(archive, move |tmp| {
        let mut out = ZipWriter::new(BufWriter::new(File::create(tmp)?));
        out.set_raw_comment(zip.comment().into()).map_err(std::io::Error::other)?;
        let mut done = vec![false; changes.len()];
        for i in 0..zip.len() {
            let raw = zip.by_index_raw(i).map_err(std::io::Error::other)?;
            let Ok(name) = raw.name().map(|n| normal(&n)) else {
                out.raw_copy_file(raw).map_err(std::io::Error::other)?;
                continue;
            };
            let mut new_name = None;
            let mut keep = true;
            for (n, change) in changes.iter().enumerate() {
                match change {
                    Change::Remove(gone) if is_or_in(&name, gone) => keep = false,
                    Change::Rename(from, to) if is_or_in(&name, from) => new_name = Some(format!("{to}{}{}", &name[from.len()..], if raw.is_dir() { "/" } else { "" })),
                    // In its old place: some programs want a certain file first.
                    Change::Bytes(own, _) | Change::File(own, _) if *own == name => {
                        keep = false;
                        if !done[n] {
                            done[n] = true;
                            put(&mut out, change)?;
                        }
                    }
                    Change::Folder(own) if *own == name => done[n] = true,
                    _ => {}
                }
            }
            if keep {
                match new_name {
                    Some(to) => out.raw_copy_file_rename(raw, to),
                    None => out.raw_copy_file(raw),
                }
                .map_err(std::io::Error::other)?;
            }
        }
        for (change, done) in changes.iter().zip(done) {
            if !done {
                put(&mut out, change)?;
            }
        }
        let mut file = out.finish().map_err(std::io::Error::other)?;
        file.flush()?;
        file.get_ref().sync_all()?;
        #[cfg(unix)]
        if let Ok(old) = std::fs::metadata(archive) {
            let _ = std::fs::set_permissions(tmp, old.permissions());
        }
        Ok(())
    })?;
    Ok(())
}

fn options(size: u64) -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).last_modified_time(unpack::zip_now()).large_file(size >= u64::from(u32::MAX))
}

fn put(out: &mut ZipWriter<BufWriter<File>>, change: &Change) -> std::io::Result<()> {
    match change {
        Change::Bytes(name, bytes) => {
            out.start_file(name.as_str(), options(bytes.len() as u64)).map_err(std::io::Error::other)?;
            out.write_all(bytes)
        }
        Change::File(name, path) => {
            let mut file = File::open(path)?;
            out.start_file(name.as_str(), options(file.metadata()?.len())).map_err(std::io::Error::other)?;
            std::io::copy(&mut file, out).map(|_| ())
        }
        Change::Folder(name) => out.add_directory(format!("{name}/"), options(0)).map_err(std::io::Error::other),
        Change::Remove(_) | Change::Rename(..) => Ok(()),
    }
}

/// The changes that put a file or folder at `name`. Links in it are never followed: they could go around in circles.
pub fn adding(from: &Path, name: &str, uncopyable: Uncopyable) -> AppResult<Vec<Change>> {
    let mut changes = Vec::new();
    let mut todo = vec![(from.to_path_buf(), name.to_string())];
    while let Some((path, name)) = todo.pop() {
        if !path.is_dir() {
            changes.push(Change::File(name, path));
            continue;
        }
        changes.push(Change::Folder(name.clone()));
        let mut children = std::fs::read_dir(&path).at(&path)?.collect::<Result<Vec<_>, _>>()?;
        children.sort_by_key(|c| std::cmp::Reverse(c.file_name()));
        for child in children {
            if !child.file_type()?.is_symlink() {
                todo.push((child.path(), format!("{name}/{}", child.file_name().to_string_lossy())));
            } else if uncopyable == Uncopyable::Refuse {
                return Err(not_moved(format!("the link {}", child.path().display())));
            }
        }
    }
    Ok(changes)
}

/// Makes a zip file of files and folders. `to` must not exist.
pub fn compress(paths: &[PathBuf], to: &Path) -> AppResult<()> {
    if to.exists() {
        return Err(AppError::InvalidArgument(format!("{} already exists", to.display())));
    }
    let mut changes = Vec::new();
    for path in paths {
        let name = path.file_name().ok_or_else(|| AppError::InvalidArgument("this folder cannot be compressed".into()))?;
        changes.extend(adding(path, &name.to_string_lossy(), Uncopyable::LeaveOut)?);
    }
    crate::storage::atomic::create_with(to, |tmp| {
        let mut out = ZipWriter::new(BufWriter::new(File::create(tmp)?));
        for change in &changes {
            put(&mut out, change)?;
        }
        out.finish().map_err(std::io::Error::other)?.flush()
    })?;
    Ok(())
}

/// Reads a file from disk, or from an archive when the path points into one.
pub fn read_path(path: &Path) -> AppResult<Vec<u8>> {
    match split(path) {
        Some((archive, inner)) => read(&archive, &inner),
        None => std::fs::read(path).at(path),
    }
}

/// Size of a file on disk or inside an archive.
pub fn size_of(path: &Path) -> AppResult<u64> {
    match split(path) {
        Some((archive, inner)) => stat(&archive, &inner)?
            .map(|e| e.size)
            .ok_or_else(|| missing(&archive, &inner)),
        None => Ok(std::fs::metadata(path).at(path)?.len()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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

    fn names(archive: &Path) -> Vec<String> {
        let mut zip = open(archive).unwrap();
        (0..zip.len()).map(|i| zip.by_index_raw(i).unwrap().name().unwrap().to_string()).collect()
    }

    #[test]
    fn unpacks_no_more_than_fits() {
        let dir = tempfile::tempdir().unwrap();
        let zip = dir.path().join("a.zip");
        let mut out = zip::ZipWriter::new(File::create(&zip).unwrap());
        out.start_file("a.txt", SimpleFileOptions::default()).unwrap();
        out.write_all(&vec![b'a'; 100_000]).unwrap();
        out.finish().unwrap();
        let good = std::fs::read(&zip).unwrap();
        // The size in the list at the end of the file, 24 bytes into its entry.
        let at = good.windows(4).position(|w| w == b"PK\x01\x02").unwrap() + 24;
        let says = |size: u32| {
            let mut bytes = good.clone();
            bytes[at..at + 4].copy_from_slice(&size.to_le_bytes());
            std::fs::write(&zip, bytes).unwrap();
        };
        let to = dir.path().join("out");
        says(10);
        assert!(extract(&zip, "", &to, Uncopyable::LeaveOut).is_err());
        assert!(!to.join("a.txt").exists());
        says(100_000);
        extract(&zip, "", &to, Uncopyable::LeaveOut).unwrap();
        assert_eq!(std::fs::metadata(to.join("a.txt")).unwrap().len(), 100_000);
    }

    #[test]
    fn changes_zip_files() {
        let dir = tempfile::tempdir().unwrap();
        let jar = sample(dir.path());
        let extra = dir.path().join("more");
        std::fs::create_dir_all(extra.join("sub")).unwrap();
        std::fs::write(extra.join("sub/a.txt"), "a").unwrap();
        let mut changes = vec![Change::Bytes("META-INF/MANIFEST.MF".into(), b"new".to_vec()), Change::Remove("empty".into()), Change::Rename("com".into(), "org".into())];
        changes.extend(adding(&extra, "more", Uncopyable::LeaveOut).unwrap());
        change(&jar, &changes).unwrap();
        assert_eq!(names(&jar), ["META-INF/MANIFEST.MF", "org/example/Main.java", "readme.txt", "more/", "more/sub/", "more/sub/a.txt"]);
        assert_eq!(read(&jar, "META-INF/MANIFEST.MF").unwrap(), b"new");
        assert_eq!(read(&jar, "org/example/Main.java").unwrap(), b"class Main {}");
        assert_eq!(read(&jar, "more/sub/a.txt").unwrap(), b"a");
        // Only the archive and the folder are left.
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
        let now = open(&jar).unwrap().by_index(5).unwrap().last_modified().unwrap();
        assert!(now.year() >= 2025);
    }

    #[test]
    fn compresses_and_extracts() {
        let dir = tempfile::tempdir().unwrap();
        let jar = sample(dir.path());
        let out = dir.path().join("out");
        extract(&jar, "", &out, Uncopyable::LeaveOut).unwrap();
        assert_eq!(std::fs::read_to_string(out.join("com/example/Main.java")).unwrap(), "class Main {}");
        assert!(out.join("empty").is_dir());
        extract(&jar, "readme.txt", &dir.path().join("one.txt"), Uncopyable::LeaveOut).unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join("one.txt")).unwrap(), "hello");
        assert!(extract(&jar, "nothing", &dir.path().join("x"), Uncopyable::LeaveOut).is_err());
        let made = dir.path().join("made.zip");
        compress(&[out], &made).unwrap();
        assert_eq!(read(&made, "out/readme.txt").unwrap(), b"hello");
        assert!(compress(&[jar], &made).is_err());
    }

    fn zip_of(path: &Path, files: &[(&str, &str)]) {
        let mut zip = ZipWriter::new(File::create(path).unwrap());
        for (name, text) in files {
            zip.start_file(*name, SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn unpacks_names_that_become_the_same() {
        let dir = tempfile::tempdir().unwrap();
        let (zip, to) = (dir.path().join("a.zip"), dir.path().join("out"));
        zip_of(&zip, &[("A.txt", "first"), ("a.txt", "second"), ("sub/x", "third")]);
        extract_all(&zip, &to).unwrap();
        let mut texts: Vec<_> = std::fs::read_dir(&to).unwrap().flatten().filter_map(|e| std::fs::read_to_string(e.path()).ok()).collect();
        texts.sort();
        assert_eq!(texts, ["first", "second"]);
        assert!(extract_all(&zip, &to).is_err() && to.join("sub/x").exists());

        // A tar that was added to: the last one counts.
        let tar = dir.path().join("a.tar");
        let mut builder = tar::Builder::new(File::create(&tar).unwrap());
        for text in ["older", "new"] {
            let mut header = tar::Header::new_gnu();
            header.set_size(text.len() as u64);
            header.set_mode(0o644);
            builder.append_data(&mut header, "a.txt", text.as_bytes()).unwrap();
        }
        builder.finish().unwrap();
        let to = dir.path().join("added");
        extract_all(&tar, &to).unwrap();
        assert_eq!(std::fs::read_dir(&to).unwrap().count(), 1);
        assert_eq!(std::fs::read_to_string(to.join("a.txt")).unwrap(), "new");
    }

    #[test]
    fn leaves_nothing_of_a_damaged_archive() {
        let dir = tempfile::tempdir().unwrap();
        let (zip, to) = (dir.path().join("a.zip"), dir.path().join("out"));
        zip_of(&zip, &[("one.txt", "good"), ("two.txt", "DAMAGE-ME")]);
        let mut bytes = std::fs::read(&zip).unwrap();
        let at = bytes.windows(9).position(|w| w == b"DAMAGE-ME").unwrap();
        bytes[at] = b'X';
        std::fs::write(&zip, bytes).unwrap();
        assert!(extract_all(&zip, &to).is_err());
        assert!(!to.exists());
    }

    #[test]
    fn many_archives_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let archives: Vec<_> = (0..12)
            .map(|i| {
                let path = dir.path().join(format!("{i}.txt.gz"));
                let mut writer = flate2::write::GzEncoder::new(File::create(&path).unwrap(), flate2::Compression::default());
                write!(writer, "text {i}").unwrap();
                writer.finish().unwrap();
                path
            })
            .collect();
        std::thread::scope(|s| {
            for start in 0..6 {
                let archives = &archives;
                s.spawn(move || {
                    for i in (0..24).map(|n| (n + start) % 12) {
                        assert_eq!(read(&archives[i], &format!("{i}.txt")).unwrap(), format!("text {i}").as_bytes());
                    }
                });
            }
        });
    }

    /// bsdtar would read the list and take in the file it names.
    #[test]
    fn a_list_of_files_is_only_text() {
        let dir = tempfile::tempdir().unwrap();
        let secret = dir.path().join("secret.txt");
        std::fs::write(&secret, "SECRET").unwrap();
        let place = secret.to_string_lossy().replace('\\', "/");
        for (name, start) in [("a.tar.bz2", "#mtree\n"), ("b.tar.bz2", "")] {
            let packed = dir.path().join(name);
            let mut writer = bzip2::write::BzEncoder::new(File::create(&packed).unwrap(), bzip2::Compression::default());
            writeln!(writer, "{start}./note.txt type=file mode=0644 contents={place}").unwrap();
            writer.finish().unwrap();
            let entries = list(&packed, "", |_| true).unwrap();
            assert_eq!(entries.len(), 1);
            assert!(read(&packed, "note.txt").is_err());
            assert!(!String::from_utf8_lossy(&read(&packed, &entries[0].name).unwrap()).contains("SECRET"));
        }
    }

    #[test]
    fn stays_in_the_folder() {
        for bad in ["../x", "a/../../x", "..\\x"] {
            assert!(safe_path(bad).is_none(), "{bad}");
        }
        assert_eq!(safe_path("/etc/passwd").unwrap(), Path::new("etc").join("passwd"));
        #[cfg(windows)]
        assert_eq!(safe_path("C:/a:b/NUL.txt").unwrap(), Path::new("C_").join("a_b").join("_NUL.txt"));
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.zip");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        zip.start_file("../out.txt", SimpleFileOptions::default()).unwrap();
        zip.write_all(b"x").unwrap();
        zip.finish().unwrap();
        extract(&path, "", &dir.path().join("in"), Uncopyable::LeaveOut).unwrap();
        assert!(!dir.path().join("out.txt").exists());
    }

    #[test]
    fn reads_other_archives() {
        let dir = tempfile::tempdir().unwrap();
        let make = |to: Box<dyn Write>| {
            let mut tar = tar::Builder::new(to);
            for (name, text) in [("./src/main.rs", "fn main() {}"), ("read\u{e9}.txt", "hi")] {
                let mut header = tar::Header::new_gnu();
                header.set_size(text.len() as u64);
                header.set_mode(0o644);
                header.set_mtime(1_700_000_000);
                tar.append_data(&mut header, name, text.as_bytes()).unwrap();
            }
            tar.into_inner().unwrap().flush().unwrap();
        };
        let plain = dir.path().join("a.tar");
        make(Box::new(File::create(&plain).unwrap()));
        let packed = dir.path().join("a.tgz");
        make(Box::new(flate2::write::GzEncoder::new(File::create(&packed).unwrap(), flate2::Compression::default())));
        let bz = dir.path().join("a.tar.bz2");
        make(Box::new(bzip2::write::BzEncoder::new(File::create(&bz).unwrap(), bzip2::Compression::default())));
        // In two frames with a note between them, as programs that work on several at once write it.
        let zst = dir.path().join("a.tar.zst");
        let whole = std::fs::read(&plain).unwrap();
        let frame = |part: &[u8]| ruzstd::encoding::compress_to_vec(part, ruzstd::encoding::CompressionLevel::Fastest);
        let (one, two) = whole.split_at(700);
        std::fs::write(&zst, [frame(one), b"\x50\x2a\x4d\x18\x03\0\0\0abc".to_vec(), frame(two)].concat()).unwrap();
        // Without `ustar`, as before 1988.
        let old = dir.path().join("a.taz");
        let mut header = tar::Header::new_old();
        header.set_path("a.txt").unwrap();
        header.set_size(2);
        header.set_mode(0o644);
        header.set_cksum();
        let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(File::create(&old).unwrap(), flate2::Compression::default()));
        builder.append(&header, &b"hi"[..]).unwrap();
        builder.into_inner().unwrap().finish().unwrap();
        assert_eq!(read(&old, "a.txt").unwrap(), b"hi");
        let mut all = vec![plain.clone(), packed, bz, zst];
        // Made by the program that reads them, where the system has it.
        if cfg!(windows) {
            let files = dir.path().join("files");
            extract(&plain, "", &files, Uncopyable::LeaveOut).unwrap();
            let to = dir.path().join("a.7z");
            let made = std::process::Command::new("C:\\Windows\\System32\\tar.exe").args(["-a", "-cf"]).arg(&to).arg("-C").arg(&files).arg(".").status().unwrap();
            assert!(made.success());
            all.push(to);
        }
        {
            // As GNU tar makes them.
            let xz = "fd377a585a000004e6d6b4460200210116000000742fe5a3e027ff00845d00170bcae78971c5ff4004aa71ba19c68267d5063c20d6da5028e2011e17feb1531440f3b5231cea72934b10d63c6b35f5dd2a71b8d2e958fd0ea0103f5c3f1e8c9a52a4e7c86d7ec48921c32e86cee51d97801fa74e3d5cbf5bd2f6b51785b0f348ddab2ef16f533180e6ea92945179b606be6f481e3c566ae97aaecd811b64b5ef368900005c680c057a75fa670001a001805000000874cc66b1c467fb020000000004595a";
            let to = dir.path().join("a.tar.xz");
            std::fs::write(&to, (0..xz.len() / 2).map(|i| u8::from_str_radix(&xz[i * 2..i * 2 + 2], 16).unwrap()).collect::<Vec<_>>()).unwrap();
            all.push(to);
        }
        for archive in all {
            let root: Vec<_> = list(&archive, "", |_| true).unwrap().into_iter().map(|e| (e.name, e.is_dir, e.size)).collect();
            assert_eq!(root, [("read\u{e9}.txt".to_string(), false, 2), ("src".to_string(), true, 0)], "{}", archive.display());
            assert_eq!(read(&archive, "src/main.rs").unwrap(), b"fn main() {}");
            assert!(change(&archive, &[Change::Remove("src".into())]).is_err());
            let out = dir.path().join("out");
            extract(&archive, "src", &out, Uncopyable::Refuse).unwrap();
            assert!(out.join("main.rs").exists());
            std::fs::remove_dir_all(out).unwrap();
        }
        let gz = dir.path().join("notes.txt.gz");
        let mut writer = flate2::write::GzEncoder::new(File::create(&gz).unwrap(), flate2::Compression::default());
        writer.write_all(b"some notes").unwrap();
        writer.finish().unwrap();
        assert_eq!(read(&gz, "notes.txt").unwrap(), b"some notes");
        assert!(is_archive_name("a.tar.gz", &["tar.gz".into()]) && !is_archive_name("a.gz", &["tar.gz".into()]) && !is_archive_name(".tar.gz", &["tar.gz".into()]));
    }
}

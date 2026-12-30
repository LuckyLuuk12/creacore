//! File system access for an opened project folder: directory listings for
//! the explorer, a recursive watcher, and file operations (create, rename,
//! move, copy, delete to the trash).
//!
//! Paths come from the user (folders they opened), so access is not limited
//! to a scope. Every blocking call runs on a worker thread.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};

use globset::{Glob, GlobSet, GlobSetBuilder};
use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{new_debouncer_opt, Config, DebounceEventResult, Debouncer, NoCache};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use self::archive::Uncopyable;
use crate::error::{AppError, AppResult, AtPath};
use crate::util::Locked;

pub mod archive;
pub mod unpack;
pub mod scan;
pub mod search;

/// How far a chain of single-child folders is followed for compact display.
const MAX_CHAIN: usize = 32;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    /// Milliseconds since the Unix epoch.
    pub modified: Option<u64>,
    /// For folders: the folder has no visible entries.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub empty: bool,
    /// For folders with exactly one visible entry: that entry (recursively),
    /// so the explorer can show `a/b/c/file.txt` on one row.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub only_child: Option<Box<Entry>>,
    /// A zip-based archive file listed as a folder (see `ListOptions::archives`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub archive: bool,
}

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ListOptions {
    #[serde(default)]
    pub show_hidden: bool,
    /// Glob patterns matched against names and root-relative paths.
    #[serde(default)]
    pub exclude: Vec<String>,
    /// Root of the project, for relative exclude patterns.
    pub root: Option<String>,
    /// Follow single-child chains (compact folders).
    #[serde(default)]
    pub lookahead: bool,
    /// Extensions of zip-based archives to list as folders (`zip`, `jar`).
    #[serde(default)]
    pub archives: Vec<String>,
}

struct Filter {
    show_hidden: bool,
    exclude: GlobSet,
    root: Option<PathBuf>,
}

impl Filter {
    fn new(options: &ListOptions) -> AppResult<Self> {
        let mut builder = GlobSetBuilder::new();
        for pattern in &options.exclude {
            let glob = Glob::new(pattern).map_err(|e| AppError::InvalidArgument(format!("bad exclude pattern {pattern}: {e}")))?;
            builder.add(glob);
        }
        let exclude = builder.build().map_err(|e| AppError::InvalidArgument(e.to_string()))?;
        Ok(Self { show_hidden: options.show_hidden, exclude, root: options.root.as_ref().map(PathBuf::from) })
    }

    fn visible(&self, path: &Path, name: &str) -> bool {
        if !self.show_hidden && name.starts_with('.') {
            return false;
        }
        if self.exclude.is_match(name) {
            return false;
        }
        if let Some(rel) = self.root.as_ref().and_then(|r| path.strip_prefix(r).ok()) {
            let rel = rel.to_string_lossy().replace('\\', "/");
            if self.exclude.is_match(&rel) {
                return false;
            }
        }
        true
    }
}

pub fn to_entry(path: &Path) -> std::io::Result<Entry> {
    let link = std::fs::symlink_metadata(path)?;
    let is_symlink = link.file_type().is_symlink();
    // A link to another computer is not followed only to list it: Windows would sign in there.
    let near = || std::fs::read_link(path).is_ok_and(|to| crate::guard::server_of(&to.to_string_lossy()).is_none());
    let meta = if is_symlink && near() { std::fs::metadata(path).unwrap_or(link) } else { link };
    Ok(Entry {
        name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.display().to_string()),
        path: path.display().to_string(),
        is_dir: meta.is_dir(),
        is_symlink,
        size: if meta.is_dir() { 0 } else { meta.len() },
        modified: meta.modified().ok().and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64),
        empty: false,
        only_child: None,
        archive: false,
    })
}

fn read_visible(dir: &Path, filter: &Filter) -> std::io::Result<Vec<PathBuf>> {
    let mut out = Vec::new();
    for item in std::fs::read_dir(dir)? {
        let Ok(item) = item else { continue };
        let name = item.file_name().to_string_lossy().into_owned();
        let path = item.path();
        if filter.visible(&path, &name) {
            out.push(path);
        }
    }
    Ok(out)
}

/// Fills `empty` / `only_child` for a folder entry by following the chain.
fn annotate(entry: &mut Entry, filter: &Filter, depth: usize) {
    if !entry.is_dir || entry.is_symlink || entry.archive || depth >= MAX_CHAIN {
        return;
    }
    let Ok(children) = read_visible(Path::new(&entry.path), filter) else { return };
    match children.len() {
        0 => entry.empty = true,
        1 => {
            if let Ok(mut child) = to_entry(&children[0]) {
                annotate(&mut child, filter, depth + 1);
                entry.only_child = Some(Box::new(child));
            }
        }
        _ => {}
    }
}

pub fn list_dir(path: &Path, options: &ListOptions) -> AppResult<Vec<Entry>> {
    let filter = Filter::new(options)?;
    if let Some((file, inner)) = archive::locate(path) {
        return archive::list(&file, &inner, |name| filter.visible(Path::new(name), name));
    }
    let mut entries = Vec::new();
    for child in read_visible(path, &filter)? {
        let Ok(mut entry) = to_entry(&child) else { continue };
        if !entry.is_dir && archive::is_archive_name(&entry.name, &options.archives) {
            entry.is_dir = true;
            entry.archive = true;
        }
        if options.lookahead {
            annotate(&mut entry, &filter, 0);
        }
        entries.push(entry);
    }
    Ok(entries)
}

/// Root-relative paths (with `/`) of the files under `root`, for quick open.
/// Folders that match the filter are skipped whole. The nearest folders come
/// first, so that what is left out of a whole disk after `limit` files lies
/// deep. `going` returns false to stop; what was found by then is the answer.
pub fn list_files(root: &Path, options: &ListOptions, limit: usize, going: impl Fn() -> bool) -> AppResult<(Vec<String>, bool)> {
    let mut options = options.clone();
    options.root.get_or_insert_with(|| root.display().to_string());
    let filter = Filter::new(&options)?;
    let mut files = Vec::new();
    let mut queue = std::collections::VecDeque::from([root.to_path_buf()]);
    while let Some(dir) = queue.pop_front() {
        if !going() {
            return Ok((files, true));
        }
        for item in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            // The kind comes with the listing; asking for each file's details is many times slower.
            let Ok(kind) = item.file_type() else { continue };
            let path = item.path();
            if !filter.visible(&path, &item.file_name().to_string_lossy()) {
                continue;
            }
            if kind.is_dir() {
                queue.push_back(path);
            } else if kind.is_file() || kind.is_symlink() {
                if files.len() >= limit {
                    return Ok((files, true));
                }
                if let Ok(rel) = path.strip_prefix(root) {
                    files.push(rel.to_string_lossy().replace('\\', "/"));
                }
            }
        }
    }
    files.sort();
    Ok((files, false))
}

/// A file found by `find_files`, with its path relative to the folder searched.
#[derive(serde::Serialize, Debug, Clone)]
pub struct Found {
    pub path: String,
    pub size: u64,
    pub modified: Option<u64>,
}

/// What came to light since the previous batch, and how many folders were looked at in all.
#[derive(serde::Serialize, Debug, Clone, Default)]
pub struct FoundBatch {
    pub files: Vec<Found>,
    pub folders: usize,
}

/// Folders of the system and of installed programs: their pictures and sounds are nobody's collection.
fn is_system(rel: &str, whole_disk: bool) -> bool {
    let rel = rel.to_lowercase();
    let name = rel.rsplit('/').next().unwrap_or_default();
    if matches!(name, "appdata" | "$recycle.bin" | "system volume information") {
        return true;
    }
    #[cfg(windows)]
    const FOLDERS: &[&str] = &["windows", "windows.old", "program files", "program files (x86)", "programdata", "recovery", "perflogs"];
    #[cfg(not(windows))]
    const FOLDERS: &[&str] = &["proc", "sys", "dev", "run", "usr", "lib", "lib64", "bin", "sbin", "boot", "etc", "snap", "system", "library", "applications", "private"];
    whole_disk && FOLDERS.contains(&rel.as_str())
}

/// Looks for files with one of `extensions` (lower case) in `root`, nearest
/// folders first, and hands them over in batches as it goes, so that a whole
/// disk shows something at once. `batch` returns false to stop. True when
/// there were more than `limit`.
pub fn find_files(root: &Path, options: &ListOptions, extensions: &[String], skip_system: bool, limit: usize, mut batch: impl FnMut(FoundBatch) -> bool) -> AppResult<bool> {
    let mut options = options.clone();
    options.root.get_or_insert_with(|| root.display().to_string());
    let filter = Filter::new(&options)?;
    let whole_disk = root.parent().is_none();
    let mut queue = std::collections::VecDeque::from([root.to_path_buf()]);
    let mut found = FoundBatch::default();
    let mut total = 0;
    let mut last = std::time::Instant::now();
    let relative = |path: &Path| path.strip_prefix(root).ok().map(|r| r.to_string_lossy().replace('\\', "/"));
    // Only the folder itself has to be readable; others may be private to someone else.
    std::fs::read_dir(root)?;
    while let Some(dir) = queue.pop_front() {
        found.folders += 1;
        for item in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let Ok(kind) = item.file_type() else { continue };
            let path = item.path();
            let name = item.file_name().to_string_lossy().into_owned();
            if kind.is_dir() {
                if filter.visible(&path, &name) && !(skip_system && relative(&path).is_some_and(|r| is_system(&r, whole_disk))) {
                    queue.push_back(path);
                }
            } else if path.extension().is_some_and(|e| extensions.contains(&e.to_string_lossy().to_lowercase())) && filter.visible(&path, &name) {
                let Some(path) = relative(&path) else { continue };
                if total >= limit {
                    batch(found);
                    return Ok(true);
                }
                total += 1;
                // Not followed when it is a link, as in `to_entry`.
                let meta = item.metadata().ok();
                found.files.push(Found {
                    path,
                    size: meta.as_ref().map_or(0, |m| m.len()),
                    modified: meta.and_then(|m| m.modified().ok()).and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64),
                });
            }
        }
        if last.elapsed().as_millis() >= 200 {
            last = std::time::Instant::now();
            let folders = found.folders;
            if !batch(std::mem::replace(&mut found, FoundBatch { files: Vec::new(), folders })) {
                return Ok(false);
            }
        }
    }
    batch(found);
    Ok(false)
}

/// Whether the name is in use, by a broken link too.
fn taken(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

/// Appends " copy", " copy 2", ... before the extension until the name is free.
pub fn unique_path(path: &Path) -> PathBuf {
    unique_name(path, false)
}

/// As `unique_path`; what follows a dot in a folder's name (`app.v2`) is no extension.
fn unique_name(path: &Path, folder: bool) -> PathBuf {
    free_name(path, folder, &|p| Ok(taken(p))).unwrap_or_else(|_| path.to_path_buf())
}

fn free_name(path: &Path, folder: bool, taken: &dyn Fn(&Path) -> AppResult<bool>) -> AppResult<PathBuf> {
    if !taken(path)? {
        return Ok(path.to_path_buf());
    }
    let parent = path.parent().unwrap_or(Path::new(""));
    let name = if folder { path.file_name() } else { path.file_stem() };
    let stem = name.map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = path.extension().filter(|_| !folder).map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    for i in 1.. {
        let suffix = if i == 1 { " copy".to_string() } else { format!(" copy {i}") };
        let candidate = parent.join(format!("{stem}{suffix}{ext}"));
        if !taken(&candidate)? {
            return Ok(candidate);
        }
    }
    unreachable!()
}

/// Copies a link inside a copied folder as a link: following it could go around in circles.
fn copy_link(from: &Path, to: &Path, uncopyable: Uncopyable) -> AppResult<()> {
    let target = std::fs::read_link(from).at(from)?;
    #[cfg(unix)]
    {
        let _ = uncopyable;
        Ok(std::os::unix::fs::symlink(target, to)?)
    }
    #[cfg(windows)]
    {
        let made = if from.is_dir() { std::os::windows::fs::symlink_dir(&target, to) } else { std::os::windows::fs::symlink_file(&target, to) };
        match made {
            // Windows may not let this user make links: a file is copied then, a folder cannot be.
            Err(_) if from.is_file() => {
                std::fs::copy(from, to).at(from)?;
                Ok(())
            }
            Err(error) if uncopyable == Uncopyable::Refuse => Err(archive::not_moved(format!("the link {} ({error})", from.display()))),
            Err(error) => {
                log::warn!("link {} not copied: {error}", from.display());
                Ok(())
            }
            Ok(()) => Ok(()),
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (target, to, uncopyable);
        Ok(())
    }
}

fn copy_recursive(from: &Path, to: &Path, uncopyable: Uncopyable) -> AppResult<()> {
    // A list instead of a call per folder: very deep folders would use up the stack.
    let mut todo = vec![(from.to_path_buf(), to.to_path_buf())];
    while let Some((from, to)) = todo.pop() {
        if !from.is_dir() {
            std::fs::copy(&from, &to).at(&from)?;
            continue;
        }
        std::fs::create_dir_all(&to).at(&to)?;
        for item in std::fs::read_dir(&from).at(&from)? {
            let item = item?;
            let target = to.join(item.file_name());
            if item.file_type()?.is_symlink() {
                copy_link(&item.path(), &target, uncopyable)?;
            } else {
                todo.push((item.path(), target));
            }
        }
    }
    Ok(())
}

/// Whether there is something at a place in an archive.
fn in_archive(place: &(PathBuf, String)) -> AppResult<bool> {
    Ok(archive::stat(&place.0, &place.1)?.is_some())
}

fn exists_already(path: &Path) -> AppError {
    AppError::InvalidArgument(format!("{} already exists", path.display()))
}

pub fn create(path: &Path, dir: bool) -> AppResult<()> {
    if let Some(place) = archive::inside(path) {
        if in_archive(&place)? {
            return Err(exists_already(path));
        }
        return archive::change(&place.0, &[if dir { archive::Change::Folder(place.1) } else { archive::Change::Bytes(place.1, Vec::new()) }]);
    }
    if taken(path) {
        return Err(AppError::InvalidArgument(format!("{} already exists", path.display())));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).at(parent)?;
    }
    if dir {
        std::fs::create_dir(path).at(path)?;
    } else {
        std::fs::OpenOptions::new().write(true).create_new(true).open(path).at(path)?;
    }
    Ok(())
}

/// Whether `path` is `folder` or in it, whatever the case and links in the way they are written.
fn is_within(path: &Path, folder: &Path) -> bool {
    if path.starts_with(folder) {
        return true;
    }
    let Ok(folder) = std::fs::canonicalize(folder) else { return false };
    // The first part of the path that exists: the rest is about to be made.
    path.ancestors().find_map(|p| std::fs::canonicalize(p).ok()).is_some_and(|p| p.starts_with(folder))
}

/// Moves into, out of or within an archive.
fn rename_in_archive(from: &Path, to: &Path) -> AppResult<()> {
    match (archive::inside(from), archive::inside(to)) {
        (Some(a), Some(b)) if a.0 == b.0 => {
            if b.1.starts_with(&format!("{}/", a.1)) {
                return Err(AppError::InvalidArgument("cannot move a folder into itself".into()));
            }
            if a.1.to_lowercase() != b.1.to_lowercase() && in_archive(&b)? {
                return Err(exists_already(to));
            }
            archive::change(&a.0, &[archive::Change::Rename(a.1, b.1)])
        }
        (a, b) => {
            if b.as_ref().map_or_else(|| Ok(taken(to)), in_archive)? {
                return Err(exists_already(to));
            }
            // Asked first: what cannot be taken away must not be copied either.
            if a.as_ref().is_some_and(|a| unpack::handles(&a.0)) {
                return Err(AppError::InvalidArgument("only zip files can be changed; copy out of this archive instead".into()));
            }
            if let Err(error) = copy_in_archive(from, to, Uncopyable::Refuse) {
                // An archive only changes when all went well; what was unpacked is taken away.
                if b.is_none() {
                    remove_copy(to);
                }
                return Err(error);
            }
            delete(&[from.to_path_buf()], Delete::Forever)
        }
    }
}

/// Takes away what a move had copied so far.
fn remove_copy(to: &Path) {
    let _ = if to.is_dir() { std::fs::remove_dir_all(to) } else { std::fs::remove_file(to) };
}

/// Copies into, out of or within archives. `to` is free.
fn copy_in_archive(from: &Path, to: &Path, uncopyable: Uncopyable) -> AppResult<()> {
    match (archive::inside(from), archive::inside(to)) {
        (Some(a), None) => archive::extract(&a.0, &a.1, to, uncopyable),
        (None, Some(b)) => archive::change(&b.0, &archive::adding(from, &b.1, uncopyable)?),
        (Some(a), Some(b)) => {
            let between = between()?;
            let result = archive::extract(&a.0, &a.1, &between.join("x"), uncopyable).and_then(|()| archive::change(&b.0, &archive::adding(&between.join("x"), &b.1, uncopyable)?));
            let _ = std::fs::remove_dir_all(between);
            result
        }
        (None, None) => copy_recursive(from, to, uncopyable),
    }
}

/// A new folder of our own for what goes from one archive to another.
fn between() -> AppResult<PathBuf> {
    static COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let folder = std::env::temp_dir().join(format!("creacore-{}-{:x}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0), COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    // Fails when somebody else made it first.
    std::fs::create_dir(&folder)?;
    Ok(folder)
}

pub fn rename(from: &Path, to: &Path) -> AppResult<()> {
    if archive::inside(from).is_some() || archive::inside(to).is_some() {
        return rename_in_archive(from, to);
    }
    // Renaming only the case of a name must work on case-insensitive systems. Elsewhere those are two files.
    let same_name = from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase();
    let same_file = same_name && matches!((std::fs::canonicalize(from), std::fs::canonicalize(to)), (Ok(a), Ok(b)) if a == b);
    if taken(to) && !same_file && from != to {
        return Err(AppError::InvalidArgument(format!("{} already exists", to.display())));
    }
    if !same_file && from != to && std::fs::symlink_metadata(from).at(from)?.is_dir() && is_within(to, from) {
        return Err(AppError::InvalidArgument("cannot move a folder into itself".into()));
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).at(parent)?;
    }
    // Another program can make a file there in the meantime.
    let moved = if same_file || from == to { std::fs::rename(from, to) } else { crate::storage::atomic::rename_new(from, to) };
    match moved {
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Err(exists_already(to)),
        // Another drive: copy, and only then take the original away.
        Err(error) if error.raw_os_error() == Some(if cfg!(windows) { 17 } else { 18 }) => move_by_copy(from, to),
        other => other.at(from),
    }
}

fn move_by_copy(from: &Path, to: &Path) -> AppResult<()> {
    let is_dir = std::fs::symlink_metadata(from).at(from)?.is_dir();
    if !copy_new(from, to, Uncopyable::Refuse)? {
        return Err(exists_already(to));
    }
    if is_dir { std::fs::remove_dir_all(from).at(from)? } else { std::fs::remove_file(from).at(from)? }
    Ok(())
}

/// Copies to a place that is free; false when it is not. What was copied goes away again after a failure.
fn copy_new(from: &Path, to: &Path, uncopyable: Uncopyable) -> AppResult<bool> {
    // Made first, so that nothing of another program is written over or taken away.
    let made = if from.is_dir() { std::fs::create_dir(to) } else { std::fs::File::create_new(to).map(drop) };
    match made {
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => return Ok(false),
        made => made.at(to)?,
    }
    copy_recursive(from, to, uncopyable).inspect_err(|_| remove_copy(to))?;
    Ok(true)
}

pub fn copy(from: &Path, to: &Path) -> AppResult<PathBuf> {
    if archive::inside(from).is_some() || archive::inside(to).is_some() {
        let folder = match archive::inside(from) {
            Some((file, inner)) => archive::stat(&file, &inner)?.is_some_and(|e| e.is_dir),
            None => from.is_dir(),
        };
        let target = free_name(to, folder, &|p| archive::inside(p).map_or_else(|| Ok(taken(p)), |place| in_archive(&place)))?;
        copy_in_archive(from, &target, Uncopyable::LeaveOut).inspect_err(|_| {
            // Half a folder looks like a whole one.
            if archive::inside(&target).is_none() {
                remove_copy(&target);
            }
        })?;
        return Ok(target);
    }
    let folder = from.is_dir();
    if folder && to != from && to.parent().is_some_and(|parent| is_within(parent, from)) {
        return Err(AppError::InvalidArgument("cannot copy a folder into itself".into()));
    }
    loop {
        let target = unique_name(to, folder);
        // The next name when another program takes this one first.
        if copy_new(from, &target, Uncopyable::LeaveOut)? {
            return Ok(target);
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Delete {
    ToTrash,
    Forever,
}

pub fn delete(paths: &[PathBuf], how: Delete) -> AppResult<()> {
    // What is in archives goes in one go for each archive; there is no trash for it.
    let (packed, paths): (Vec<_>, Vec<_>) = paths.iter().partition(|p| archive::inside(p).is_some());
    let mut archives: std::collections::BTreeMap<PathBuf, Vec<archive::Change>> = Default::default();
    for (file, inner) in packed.into_iter().filter_map(|p| archive::inside(p)) {
        archives.entry(file).or_default().push(archive::Change::Remove(inner));
    }
    for (file, changes) in archives {
        archive::change(&file, &changes)?;
    }
    if paths.is_empty() {
        return Ok(());
    }
    if how == Delete::Forever {
        for path in paths {
            let meta = std::fs::symlink_metadata(path).at(path)?;
            if meta.file_type().is_symlink() {
                // The link goes, never what it points to. Windows removes links to folders as folders.
                std::fs::remove_file(path).or_else(|_| std::fs::remove_dir(path)).at(path)?;
            } else if meta.is_dir() {
                std::fs::remove_dir_all(path).at(path)?;
            } else {
                std::fs::remove_file(path).at(path)?;
            }
        }
        Ok(())
    } else {
        #[cfg(desktop)]
        return trash::delete_all(paths).map_err(|e| AppError::Internal(format!("could not move to the trash: {e}")));
        // Phones have no trash to move files to.
        #[cfg(mobile)]
        return Err(AppError::Command("this system has no trash; delete permanently instead".into()));
    }
}

// ---- watcher -----------------------------------------------------------------

/// Event payload: folders whose listing may have changed.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChangedEvent {
    pub root: String,
    pub folders: Vec<String>,
}

pub const CHANGED_EVENT: &str = "project://changed";

/// The folder, and what watches it.
type FolderWatcher = (String, Debouncer<RecommendedWatcher, NoCache>);

/// One recursive watcher per window (keyed by window label), so windows on
/// different folders do not replace each other's watcher.
#[derive(Default)]
pub struct ProjectWatcher {
    inner: Mutex<std::collections::HashMap<String, FolderWatcher>>,
}

impl ProjectWatcher {
    pub fn watch(&self, app: AppHandle, window: String, root: String) -> AppResult<()> {
        // Drop the window's previous watcher first (outside the lock it is cheap anyway).
        self.stop(&window);
        let event_root = root.clone();
        // Someone who opens a whole disk also has CreaCore's own files in it. Those change
        // because of what CreaCore does, which would then go on forever.
        let paths = app.path();
        let own: Vec<PathBuf> = [paths.app_data_dir(), paths.app_local_data_dir(), paths.app_log_dir(), paths.app_cache_dir()]
            .into_iter()
            .flatten()
            .filter(|own| !Path::new(&root).starts_with(own))
            .collect();
        // No file-id cache: building one walks every file under the root first,
        // which took over a minute on large folders. Only folder changes are reported.
        let config = Config::default().with_timeout(Duration::from_millis(250));
        let handler = move |result: DebounceEventResult| {
            let events = match result {
                Ok(events) => events,
                Err(errors) => return errors.iter().for_each(|e| log::warn!("watching {event_root}: {e}")),
            };
            let mut folders: std::collections::BTreeSet<String> = Default::default();
            for event in events {
                for path in event.paths.iter().filter(|p| !own.iter().any(|own| p.starts_with(own))) {
                    // The parent's listing changes; a changed folder may also have new children.
                    for candidate in [path.parent(), Some(path.as_path())].into_iter().flatten() {
                        folders.insert(candidate.display().to_string());
                    }
                }
            }
            if !folders.is_empty() {
                let _ = app.emit(CHANGED_EVENT, ChangedEvent { root: event_root.clone(), folders: folders.into_iter().collect() });
            }
        };
        let mut debouncer = new_debouncer_opt::<_, RecommendedWatcher, NoCache>(config, handler, NoCache)
        .map_err(|e| AppError::Internal(format!("could not start the file watcher: {e}")))?;
        debouncer
            .watch(Path::new(&root), RecursiveMode::Recursive)
            .map_err(|e| AppError::Internal(format!("could not watch {root}: {e}")))?;
        let mut guard = self.inner.locked();
        guard.insert(window, (root, debouncer));
        Ok(())
    }

    pub fn stop(&self, window: &str) {
        let removed = self.inner.locked().remove(window);
        drop(removed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_files_without_excluded_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("src/lib")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::write(root.join("src/lib/a.ts"), "").unwrap();
        std::fs::write(root.join("README.md"), "").unwrap();
        std::fs::write(root.join("node_modules/pkg/index.js"), "").unwrap();
        let options = ListOptions { show_hidden: true, exclude: vec!["node_modules".into()], root: None, lookahead: false, archives: vec![] };
        let (files, truncated) = list_files(root, &options, 100, || true).unwrap();
        assert_eq!(files, vec!["README.md".to_string(), "src/lib/a.ts".to_string()]);
        assert!(!truncated);
        assert_eq!(list_files(root, &options, 1, || true).unwrap(), (vec!["README.md".to_string()], true));
        assert_eq!(list_files(root, &options, 100, || false).unwrap(), (vec![], true));
    }

    #[test]
    fn finds_media_near_first_and_can_stop() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("a/deep/er")).unwrap();
        std::fs::create_dir_all(root.join("AppData/x")).unwrap();
        for file in ["a/deep/er/z.PNG", "top.mp3", "a/b.jpg", "a/notes.txt", "AppData/x/icon.png"] {
            std::fs::write(root.join(file), "abc").unwrap();
        }
        let kinds = ["png", "jpg", "mp3"].map(String::from);
        let search = |skip: bool, limit: usize| {
            let mut paths = Vec::new();
            let more = find_files(root, &options(false), &kinds, skip, limit, |b| {
                paths.extend(b.files.into_iter().map(|f| (f.path, f.size)));
                true
            })
            .unwrap();
            (paths.into_iter().map(|(p, size)| { assert_eq!(size, 3); p }).collect::<Vec<_>>(), more)
        };
        assert_eq!(search(true, 100), (vec!["top.mp3".to_string(), "a/b.jpg".into(), "a/deep/er/z.PNG".into()], false));
        assert_eq!(search(false, 100).0.len(), 4);
        assert_eq!(search(true, 1), (vec!["top.mp3".to_string()], true));
        assert!(find_files(&root.join("gone"), &options(false), &kinds, true, 9, |_| true).is_err());
        assert!(is_system("Users/me/AppData", true) && !is_system("Users/me/Windows", true));
    }

    fn options(lookahead: bool) -> ListOptions {
        ListOptions { show_hidden: false, exclude: vec!["node_modules".into()], root: None, lookahead, archives: vec![] }
    }

    #[test]
    fn follows_single_child_chains() {
        let dir = tempfile::tempdir().unwrap();
        let deep = dir.path().join("a").join("b").join("c");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("only.txt"), "x").unwrap();
        std::fs::create_dir_all(dir.path().join("empty")).unwrap();
        std::fs::create_dir_all(dir.path().join("node_modules")).unwrap();
        std::fs::write(dir.path().join(".hidden"), "").unwrap();

        let mut entries = list_dir(dir.path(), &options(true)).unwrap();
        entries.sort_by(|a, b| a.name.cmp(&b.name));
        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["a", "empty"]);
        let b = entries[0].only_child.as_ref().unwrap();
        let c = b.only_child.as_ref().unwrap();
        assert_eq!(c.only_child.as_ref().unwrap().name, "only.txt");
        assert!(entries[1].empty);
    }

    #[test]
    fn rename_refuses_existing_and_copy_finds_free_name() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.txt");
        let b = dir.path().join("b.txt");
        std::fs::write(&a, "a").unwrap();
        std::fs::write(&b, "b").unwrap();
        assert!(rename(&a, &b).is_err());
        let copied = copy(&a, &a).unwrap();
        assert_eq!(copied.file_name().unwrap(), "a copy.txt");
        let copied2 = copy(&a, &a).unwrap();
        assert_eq!(copied2.file_name().unwrap(), "a copy 2.txt");
    }

    #[test]
    fn a_copy_takes_nothing_from_others() {
        let dir = tempfile::tempdir().unwrap();
        let path = |name: &str| dir.path().join(name);
        std::fs::write(path("a"), "a").unwrap();
        std::fs::write(path("theirs"), "theirs").unwrap();
        assert!(!copy_new(&path("a"), &path("theirs"), Uncopyable::LeaveOut).unwrap());
        assert!(move_by_copy(&path("a"), &path("theirs")).is_err());
        assert_eq!(std::fs::read_to_string(path("theirs")).unwrap(), "theirs");
        assert!(copy(&path("gone"), &path("new")).is_err());
        assert!(!path("new").exists() && path("a").exists());
    }

    #[test]
    fn folders_are_not_moved_or_copied_into_themselves() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("app.v2");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("a.txt"), "a").unwrap();
        assert!(copy(&folder, &folder.join("inner")).is_err());
        assert!(rename(&folder, &folder.join("inner")).is_err());
        if cfg!(windows) {
            assert!(copy(&folder, &dir.path().join("APP.V2").join("inner")).is_err());
            assert!(rename(&folder, &dir.path().join("APP.V2").join("inner")).is_err());
        }
        assert_eq!(copy(&folder, &folder).unwrap().file_name().unwrap(), "app.v2 copy");
        // Only the case of the name changes.
        rename(&folder, &dir.path().join("App.v2")).unwrap();
        assert!(std::fs::read_dir(dir.path()).unwrap().flatten().any(|e| e.file_name() == "App.v2"));
    }

    /// A link to a folder that needs no special rights: on Windows a junction.
    fn link_folder(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(link).arg(target).output().unwrap().status.success());
    }

    #[test]
    fn a_move_keeps_the_original_when_a_link_cannot_come_along() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to, real) = (dir.path().join("from"), dir.path().join("to"), dir.path().join("real"));
        for folder in [&from, &real] {
            std::fs::create_dir(folder).unwrap();
            std::fs::write(folder.join("a.txt"), "a").unwrap();
        }
        link_folder(&real, &from.join("link"));

        let zip = dir.path().join("z.zip");
        archive::compress(&[real.join("a.txt")], &zip).unwrap();
        assert!(rename(&from, &zip.join("from")).unwrap_err().to_string().contains("nothing was moved"));
        assert!(from.join("link/a.txt").exists() && archive::stat(&zip, "from").unwrap().is_none());
        // Copying goes on without it.
        copy(&from, &zip.join("from")).unwrap();
        assert!(archive::stat(&zip, "from/a.txt").unwrap().is_some() && archive::stat(&zip, "from/link").unwrap().is_none());

        // To another drive: whether Windows lets this user make the link differs.
        match move_by_copy(&from, &to) {
            Ok(()) => assert!(to.join("link/a.txt").exists() && !from.exists()),
            Err(_) => assert!(from.join("link/a.txt").exists() && !to.exists()),
        }
        assert!(real.join("a.txt").exists());
    }

    #[test]
    fn a_move_out_of_a_zip_keeps_names_that_do_not_fit() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let (zip, to) = (dir.path().join("z.zip"), dir.path().join("out"));
        let pack = |names: &[&str]| {
            let mut writer = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
            for name in names {
                writer.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
                writer.write_all(name.as_bytes()).unwrap();
            }
            writer.finish().unwrap();
        };
        let refused = |names: &[&str]| {
            pack(names);
            let before = std::fs::read(&zip).unwrap();
            assert!(rename(&zip.join("in"), &to).unwrap_err().to_string().contains("nothing was moved"), "{names:?}");
            assert!(!to.exists() && std::fs::read(&zip).unwrap() == before, "{names:?}");
        };
        refused(&["in/a.txt", "in/../b.txt"]);
        if cfg!(windows) {
            refused(&["in/A.txt", "in/a.txt"]);
            refused(&["in/a:b", "in/a_b"]);
        }
        pack(&["in/a.txt", "in/deep/b.txt", "other/../c.txt"]);
        rename(&zip.join("in"), &to).unwrap();
        assert!(to.join("deep/b.txt").exists() && archive::stat(&zip, "in").unwrap().is_none());
    }

    #[test]
    fn a_move_by_copy_takes_everything_along() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("from"), dir.path().join("to"));
        std::fs::create_dir_all(from.join("deep")).unwrap();
        std::fs::write(from.join("deep/a.txt"), "a").unwrap();
        move_by_copy(&from, &to).unwrap();
        assert_eq!(std::fs::read(to.join("deep/a.txt")).unwrap(), b"a");
        assert!(!from.exists());
    }
}

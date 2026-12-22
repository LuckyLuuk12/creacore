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
use tauri::{AppHandle, Emitter};

use crate::error::{AppError, AppResult};

pub mod archive;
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

fn to_entry(path: &Path) -> std::io::Result<Entry> {
    let link = std::fs::symlink_metadata(path)?;
    let is_symlink = link.file_type().is_symlink();
    let meta = if is_symlink { std::fs::metadata(path).unwrap_or(link) } else { link };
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

/// Appends " copy", " copy 2", ... before the extension until the name is free.
/// Root-relative paths (with `/`) of the files under `root`, for quick open.
/// Folders that match the filter are skipped whole; stops after `limit` files.
pub fn list_files(root: &Path, options: &ListOptions, limit: usize) -> AppResult<(Vec<String>, bool)> {
    let mut options = options.clone();
    options.root.get_or_insert_with(|| root.display().to_string());
    let filter = Filter::new(&options)?;
    let mut files = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(children) = read_visible(&dir, &filter) else { continue };
        for path in children {
            let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
            if meta.is_dir() {
                stack.push(path);
            } else if meta.is_file() || meta.file_type().is_symlink() {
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

pub fn unique_path(path: &Path) -> PathBuf {
    if !path.exists() {
        return path.to_path_buf();
    }
    let parent = path.parent().unwrap_or(Path::new(""));
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    for i in 1.. {
        let suffix = if i == 1 { " copy".to_string() } else { format!(" copy {i}") };
        let candidate = parent.join(format!("{stem}{suffix}{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!()
}

fn copy_recursive(from: &Path, to: &Path) -> std::io::Result<()> {
    if from.is_dir() {
        std::fs::create_dir_all(to)?;
        for item in std::fs::read_dir(from)? {
            let item = item?;
            copy_recursive(&item.path(), &to.join(item.file_name()))?;
        }
        Ok(())
    } else {
        std::fs::copy(from, to).map(|_| ())
    }
}

pub fn create(path: &Path, dir: bool) -> AppResult<()> {
    if path.exists() {
        return Err(AppError::InvalidArgument(format!("{} already exists", path.display())));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if dir {
        std::fs::create_dir(path)?;
    } else {
        std::fs::OpenOptions::new().write(true).create_new(true).open(path)?;
    }
    Ok(())
}

pub fn rename(from: &Path, to: &Path) -> AppResult<()> {
    // Renaming only the case of a name must work on case-insensitive systems.
    let same_file = from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase();
    if to.exists() && !same_file {
        return Err(AppError::InvalidArgument(format!("{} already exists", to.display())));
    }
    if to.starts_with(from) && from != to {
        return Err(AppError::InvalidArgument("cannot move a folder into itself".into()));
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::rename(from, to)?;
    Ok(())
}

pub fn copy(from: &Path, to: &Path) -> AppResult<PathBuf> {
    if from.is_dir() && to.starts_with(from) && to != from {
        return Err(AppError::InvalidArgument("cannot copy a folder into itself".into()));
    }
    let target = unique_path(to);
    copy_recursive(from, &target)?;
    Ok(target)
}

pub fn delete(paths: &[PathBuf], permanent: bool) -> AppResult<()> {
    if permanent {
        for path in paths {
            if path.is_dir() {
                std::fs::remove_dir_all(path)?;
            } else {
                std::fs::remove_file(path)?;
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

/// One recursive watcher per window (keyed by window label), so windows on
/// different folders do not replace each other's watcher.
#[derive(Default)]
pub struct ProjectWatcher {
    inner: Mutex<std::collections::HashMap<String, (String, Debouncer<RecommendedWatcher, NoCache>)>>,
}

impl ProjectWatcher {
    pub fn watch(&self, app: AppHandle, window: String, root: String) -> AppResult<()> {
        // Drop the window's previous watcher first (outside the lock it is cheap anyway).
        self.stop(&window);
        let event_root = root.clone();
        // No file-id cache: building one walks every file under the root first,
        // which took over a minute on large folders. Only folder changes are reported.
        let config = Config::default().with_timeout(Duration::from_millis(250));
        let handler = move |result: DebounceEventResult| {
            let Ok(events) = result else { return };
            let mut folders: Vec<String> = Vec::new();
            for event in events {
                for path in &event.paths {
                    // The parent's listing changes; a changed folder may also have new children.
                    for candidate in [path.parent(), Some(path.as_path())].into_iter().flatten() {
                        let s = candidate.display().to_string();
                        if !folders.contains(&s) {
                            folders.push(s);
                        }
                    }
                }
            }
            if !folders.is_empty() {
                let _ = app.emit(CHANGED_EVENT, ChangedEvent { root: event_root.clone(), folders });
            }
        };
        let mut debouncer = new_debouncer_opt::<_, RecommendedWatcher, NoCache>(config, handler, NoCache)
        .map_err(|e| AppError::Internal(format!("could not start the file watcher: {e}")))?;
        debouncer
            .watch(Path::new(&root), RecursiveMode::Recursive)
            .map_err(|e| AppError::Internal(format!("could not watch {root}: {e}")))?;
        let mut guard = self.inner.lock().map_err(|_| AppError::Internal("watcher lock poisoned".into()))?;
        guard.insert(window, (root, debouncer));
        Ok(())
    }

    pub fn stop(&self, window: &str) {
        let removed = self.inner.lock().ok().and_then(|mut guard| guard.remove(window));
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
        let (files, truncated) = list_files(root, &options, 100).unwrap();
        assert_eq!(files, vec!["README.md".to_string(), "src/lib/a.ts".to_string()]);
        assert!(!truncated);
        assert_eq!(list_files(root, &options, 1).unwrap().1, true);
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
}

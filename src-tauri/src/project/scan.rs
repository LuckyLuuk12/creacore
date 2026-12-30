//! What takes the space in a folder, and which files are the same.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{DirEntry, File, Metadata};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::error::AppResult;
use crate::util::Locked;

/// Files compared by their first part before they are read whole.
const HEAD: usize = 16 * 1024;
const LARGEST: usize = 200;
/// Folders deeper than this count as part of the one they are in: a level more
/// is a call more, here and on the page, and there is a limit to those.
const DEEPEST: usize = 100;

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub files: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fraction: Option<f64>,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct FolderSize {
    pub name: String,
    pub size: u64,
    pub files: usize,
    pub folders: Vec<FolderSize>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SizedFile {
    pub path: String,
    pub size: u64,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub tree: FolderSize,
    pub largest: Vec<SizedFile>,
    pub unreadable: usize,
    pub cancelled: bool,
}

/// Walks a folder without following links. `file` gets every file; the
/// result says how many folders could not be read.
struct Walk<'a> {
    cancel: &'a AtomicBool,
    progress: &'a dyn Fn(Progress),
    files: usize,
    unreadable: usize,
}

impl Walk<'_> {
    fn entries(&mut self, dir: &Path) -> Vec<(DirEntry, Metadata)> {
        let Ok(read) = std::fs::read_dir(dir) else {
            self.unreadable += 1;
            return Vec::new();
        };
        read.flatten().filter_map(|e| e.metadata().ok().map(|m| (e, m))).collect()
    }

    fn count(&mut self) {
        self.files += 1;
        if self.files.is_multiple_of(2000) {
            (self.progress)(Progress { files: self.files, fraction: None });
        }
    }

    fn measure(&mut self, dir: &Path, name: String, depth: usize, largest: &mut Vec<SizedFile>) -> FolderSize {
        let mut folder = FolderSize { name, ..Default::default() };
        let mut entries = self.entries(dir);
        while let Some((entry, meta)) = entries.pop() {
            if self.cancel.load(Ordering::Relaxed) {
                break;
            }
            let kind = meta.file_type();
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() && depth >= DEEPEST {
                entries.extend(self.entries(&entry.path()));
            } else if kind.is_dir() {
                let child = self.measure(&entry.path(), entry.file_name().to_string_lossy().into_owned(), depth + 1, largest);
                folder.size += child.size;
                folder.files += child.files;
                folder.folders.push(child);
            } else if kind.is_file() {
                self.count();
                folder.size += meta.len();
                folder.files += 1;
                if largest.len() < LARGEST || largest.last().is_some_and(|l| l.size < meta.len()) {
                    let at = largest.partition_point(|l| l.size >= meta.len());
                    largest.insert(at, SizedFile { path: entry.path().display().to_string(), size: meta.len() });
                    largest.truncate(LARGEST);
                }
            }
        }
        folder.folders.sort_by_key(|f| std::cmp::Reverse(f.size));
        folder
    }
}

/// Leaves out folders too small to matter, so a whole drive stays a small answer.
fn prune(folder: &mut FolderSize, least: u64) {
    folder.folders.retain(|f| f.size >= least);
    for f in &mut folder.folders {
        prune(f, least);
    }
}

pub fn usage(root: &Path, cancel: &AtomicBool, progress: &dyn Fn(Progress)) -> AppResult<Usage> {
    std::fs::read_dir(root)?;
    let mut walk = Walk { cancel, progress, files: 0, unreadable: 0 };
    let mut largest = Vec::new();
    let mut tree = walk.measure(root, root.display().to_string(), 0, &mut largest);
    if walk.files > 20_000 {
        let least = tree.size / 20_000;
        prune(&mut tree, least);
    }
    Ok(Usage { tree, largest, unreadable: walk.unreadable, cancelled: cancel.load(Ordering::Relaxed) })
}

/// How many files there are of each kind, for the suggestions of the first start.
#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Kinds {
    /// By extension, in lower case.
    pub extensions: HashMap<String, usize>,
    /// By name, for the names asked about.
    pub names: HashMap<String, usize>,
    pub files: usize,
    /// False when time or the number of files ran out first.
    pub complete: bool,
}

/// Folders full of files that a program put there.
const MADE_BY_PROGRAMS: [&str; 9] = ["node_modules", "target", "build", "dist", "vendor", "venv", "__pycache__", "appdata", "library"];

/// Counts the kinds of files in some folders by their names; no file is
/// opened. Goes a level deeper at a time, so what a person sees first counts
/// also when `limit` or `most` files end it.
pub fn kinds(roots: &[PathBuf], names: &[String], limit: Duration, most: usize, cancel: &AtomicBool) -> Kinds {
    let until = Instant::now() + limit;
    let mut out = Kinds { complete: true, ..Default::default() };
    // Documents can be a folder in another one of the list (OneDrive).
    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut todo: VecDeque<PathBuf> = roots.iter().cloned().collect();
    while let Some(dir) = todo.pop_front() {
        if !seen.insert(dir.clone()) {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            if out.files >= most || Instant::now() >= until || cancel.load(Ordering::Relaxed) {
                out.complete = false;
                return out;
            }
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if kind.is_symlink() || name.starts_with('.') {
                continue;
            }
            if kind.is_dir() {
                if !MADE_BY_PROGRAMS.contains(&name.as_str()) {
                    todo.push_back(entry.path());
                }
            } else if kind.is_file() {
                out.files += 1;
                if let Some((_, extension)) = name.rsplit_once('.') {
                    *out.extensions.entry(extension.to_string()).or_default() += 1;
                }
                if names.contains(&name) {
                    *out.names.entry(name).or_default() += 1;
                }
            }
        }
    }
    out
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SameFile {
    pub path: String,
    pub modified: Option<u64>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub size: u64,
    pub files: Vec<SameFile>,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Duplicates {
    pub groups: Vec<DuplicateGroup>,
    pub cancelled: bool,
}

/// Files that only exist online (OneDrive and others) would be downloaded by reading them.
pub(crate) fn online_only(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const OFFLINE: u32 = 0x1000;
        const RECALL_ON_OPEN: u32 = 0x4_0000;
        const RECALL_ON_DATA_ACCESS: u32 = 0x40_0000;
        meta.file_attributes() & (OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS) != 0
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        false
    }
}

fn hash(path: &Path, limit: Option<usize>, cancel: &AtomicBool, read: &AtomicU64) -> Option<[u8; 32]> {
    let mut file = File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; limit.unwrap_or(1024 * 1024)];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return None;
        }
        let n = file.read(&mut buffer).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
        read.fetch_add(n as u64, Ordering::Relaxed);
        if limit.is_some() {
            break;
        }
    }
    Some(hasher.finalize().into())
}

type Candidate = (PathBuf, Option<u64>);

/// Runs `work` over all groups on a few threads (more would only make a hard disk seek).
fn split_groups(groups: Vec<(u64, Vec<Candidate>)>, work: &(dyn Fn(&Path) -> Option<[u8; 32]> + Sync)) -> Vec<(u64, Vec<Candidate>)> {
    let next = AtomicUsize::new(0);
    let out = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                while let Some((size, files)) = groups.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let mut same: HashMap<[u8; 32], Vec<Candidate>> = HashMap::new();
                    for file in files {
                        if let Some(h) = work(&file.0) {
                            same.entry(h).or_default().push(file.clone());
                        }
                    }
                    out.locked().extend(same.into_values().filter(|f| f.len() > 1).map(|f| (*size, f)));
                }
            });
        }
    });
    out.into_inner().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Files under `root` with exactly the same contents, the largest waste first.
pub fn duplicates(root: &Path, min_size: u64, extensions: &[String], skip: &[String], cancel: &AtomicBool, progress: &(dyn Fn(Progress) + Sync)) -> AppResult<Duplicates> {
    std::fs::read_dir(root)?;
    let mut walk = Walk { cancel, progress, files: 0, unreadable: 0 };
    let mut by_size: HashMap<u64, Vec<Candidate>> = HashMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if cancel.load(Ordering::Relaxed) {
            return Ok(Duplicates { cancelled: true, ..Default::default() });
        }
        for (entry, meta) in walk.entries(&dir) {
            let kind = meta.file_type();
            if kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() {
                if !skip.iter().any(|s| entry.file_name().eq_ignore_ascii_case(s)) {
                    stack.push(path);
                }
            } else if kind.is_file() {
                walk.count();
                let wanted = extensions.is_empty() || path.extension().is_some_and(|e| extensions.iter().any(|x| e.eq_ignore_ascii_case(x)));
                if meta.len() >= min_size.max(1) && wanted && !online_only(&meta) {
                    let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
                    by_size.entry(meta.len()).or_default().push((path, modified));
                }
            }
        }
    }
    let files = walk.files;
    let ignored = AtomicU64::new(0);
    let groups: Vec<_> = by_size.into_iter().filter(|(_, f)| f.len() > 1).collect();
    let groups = split_groups(groups, &|path| hash(path, Some(HEAD), cancel, &ignored));
    let (small, large): (Vec<_>, Vec<_>) = groups.into_iter().partition(|(size, _)| *size <= HEAD as u64);
    let total: u64 = large.iter().map(|(size, f)| size * f.len() as u64).sum();
    let read = AtomicU64::new(0);
    let mut same = split_groups(large, &|path| {
        let h = hash(path, None, cancel, &read);
        progress(Progress { files, fraction: Some(read.load(Ordering::Relaxed) as f64 / total.max(1) as f64) });
        h
    });
    // Reading stops at the first short read, so small files are hashed whole once more.
    same.extend(split_groups(small, &|path| hash(path, None, cancel, &ignored)));
    same.sort_by_key(|(size, f)| std::cmp::Reverse(size * (f.len() as u64 - 1)));
    let groups = same
        .into_iter()
        .map(|(size, mut files)| {
            files.sort();
            DuplicateGroup { size, files: files.into_iter().map(|(p, modified)| SameFile { path: p.display().to_string(), modified }).collect() }
        })
        .collect();
    Ok(Duplicates { groups, cancelled: cancel.load(Ordering::Relaxed) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn very_deep_folders_do_not_use_up_the_stack() {
        let dir = tempfile::tempdir().unwrap();
        let top = dir.path().join("top");
        let mut deep = top.clone();
        for _ in 0..1200 {
            std::fs::create_dir(&deep).unwrap();
            deep.push("d");
        }
        std::fs::write(deep.with_file_name("a.txt"), "hello").unwrap();
        let copy = dir.path().join("copy");
        let small_stack = std::thread::Builder::new().stack_size(512 * 1024);
        let made = small_stack.spawn(move || {
            crate::project::copy(&top, &copy).unwrap();
            usage(&copy, &AtomicBool::new(false), &|_| {}).unwrap()
        });
        let usage = made.unwrap().join().unwrap();
        assert_eq!((usage.tree.size, usage.tree.files, usage.largest.len()), (5, 1, 1));
        let (mut depth, mut folder) = (0, &usage.tree);
        while let Some(next) = folder.folders.first() {
            (depth, folder) = (depth + 1, next);
        }
        assert_eq!((depth, folder.size), (DEEPEST, 5));
    }

    #[test]
    fn counts_kinds() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for name in ["a.PNG", "sub/b.png", "sub/deep/pack.mcmeta", "node_modules/x.js", ".git/config.txt", "noext"] {
            let path = root.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, b"").unwrap();
        }
        let cancel = AtomicBool::new(false);
        let long = Duration::from_secs(60);
        // The same folder twice, and one inside the other, count once.
        let roots = [root.to_path_buf(), root.join("sub"), root.to_path_buf(), root.join("missing")];
        let k = kinds(&roots, &["pack.mcmeta".into(), "level.dat".into()], long, 1000, &cancel);
        assert_eq!((k.files, k.complete), (4, true));
        assert_eq!(k.extensions, HashMap::from([("png".to_string(), 2), ("mcmeta".to_string(), 1)]));
        assert_eq!(k.names, HashMap::from([("pack.mcmeta".to_string(), 1)]));
        let few = kinds(&roots, &[], long, 1, &cancel);
        assert_eq!((few.files, few.complete), (1, false));
        assert!(!kinds(&roots, &[], Duration::ZERO, 1000, &cancel).complete);
    }

    #[test]
    fn measures_and_compares() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let write = |name: &str, bytes: &[u8]| {
            let path = root.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        };
        let mut big = vec![7u8; 40_000];
        write("a/big.bin", &big);
        write("b/c/big copy.bin", &big);
        // The same size and the same start, but another end.
        big[39_999] = 8;
        write("b/other.bin", &big);
        write("x.txt", b"same");
        write("a/y.TXT", b"same");
        write("a/z.txt", b"none");
        write("empty1", b"");
        write("empty2", b"");
        write("node_modules/x.txt", b"same");
        let cancel = AtomicBool::new(false);
        let u = usage(root, &cancel, &|_| {}).unwrap();
        assert_eq!((u.tree.size, u.tree.files), (120_016, 9));
        assert_eq!(u.tree.folders.iter().map(|f| (f.name.as_str(), f.size)).collect::<Vec<_>>(), [("b", 80_000), ("a", 40_008), ("node_modules", 4)]);
        assert_eq!(u.largest[0].size, 40_000);

        let skip = ["node_modules".to_string()];
        let d = duplicates(root, 1, &[], &skip, &cancel, &|_| {}).unwrap();
        let names = |g: &DuplicateGroup| g.files.iter().map(|f| Path::new(&f.path).file_name().unwrap().to_string_lossy().into_owned()).collect::<Vec<_>>();
        assert_eq!(d.groups.iter().map(|g| (g.size, names(g))).collect::<Vec<_>>(), [(40_000, vec!["big.bin".into(), "big copy.bin".into()]), (4, vec!["y.TXT".into(), "x.txt".into()])]);
        assert_eq!(duplicates(root, 1, &["txt".into()], &skip, &cancel, &|_| {}).unwrap().groups.len(), 1);
        cancel.store(true, Ordering::Relaxed);
        assert!(duplicates(root, 1, &[], &skip, &cancel, &|_| {}).unwrap().cancelled);
    }
}

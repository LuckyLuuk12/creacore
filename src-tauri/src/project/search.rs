//! Find in Files: searches the text of a project folder on worker threads.
//! Matches are found line by line; columns are UTF-16 units, as in the webview.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

use globset::{Glob, GlobSet, GlobSetBuilder};
use ignore::{WalkBuilder, WalkState};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use super::{Filter, ListOptions};
use crate::error::{AppError, AppResult};

const MAX_FILE: u64 = 5 * 1024 * 1024;
/// A zero byte in the first part of a file marks it as binary.
const SNIFF: usize = 8 * 1024;
/// Characters shown before a match, and in total, of a long line.
const BEFORE: usize = 60;
const SHOWN: usize = 300;

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub pattern: String,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub match_case: bool,
    #[serde(default)]
    pub whole_word: bool,
    /// Glob patterns a file must match one of (none: every file).
    #[serde(default)]
    pub include: Vec<String>,
    #[serde(default)]
    pub exclude: Vec<String>,
    /// Leave out what `.gitignore` leaves out.
    #[serde(default)]
    pub use_ignore_files: bool,
    /// Absolute paths to leave out (files with unsaved changes; the webview searches those).
    #[serde(default)]
    pub skip: Vec<String>,
    /// Also search files that are only online (OneDrive and others), which downloads them.
    #[serde(default)]
    pub online_files: bool,
    pub limit: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    /// Zero-based.
    pub line: u32,
    pub start: u32,
    pub end: u32,
    /// The line, or the part of a long line around the match.
    pub preview: String,
    /// Where `preview` starts in the line.
    pub offset: u32,
    /// The matched text (it may be cut out of `preview`).
    pub text: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileMatches {
    pub path: String,
    pub matches: Vec<Match>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub files: usize,
    pub matches: usize,
    /// Files left out because they are larger than 5 MB.
    pub too_large: usize,
    /// Files left out because reading them would download them.
    pub online: usize,
    pub limited: bool,
    pub cancelled: bool,
}

fn globs(patterns: &[String]) -> AppResult<GlobSet> {
    let mut builder = GlobSetBuilder::new();
    for pattern in patterns {
        let glob = Glob::new(pattern).map_err(|e| AppError::InvalidArgument(format!("bad file pattern {pattern}: {e}")))?;
        builder.add(glob);
    }
    builder.build().map_err(|e| AppError::InvalidArgument(e.to_string()))
}

pub fn compile(query: &Query) -> AppResult<Regex> {
    if query.pattern.is_empty() {
        return Err(AppError::InvalidArgument("nothing to search for".into()));
    }
    let source = if query.regex { query.pattern.clone() } else { regex::escape(&query.pattern) };
    RegexBuilder::new(&source)
        .case_insensitive(!query.match_case)
        .build()
        .map_err(|e| AppError::InvalidArgument(format!("invalid regular expression: {e}")))
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn utf16(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The matches in one line (without its line break).
fn match_line(re: &Regex, whole_word: bool, line: &str, number: u32, room: usize, out: &mut Vec<Match>) {
    // Counted on from the match before: from the start each time takes minutes on a long line with many matches.
    let (mut counted, mut units) = (0, 0);
    for m in re.find_iter(line) {
        if out.len() >= room {
            return;
        }
        if m.is_empty() {
            continue;
        }
        if whole_word && (line[..m.start()].chars().next_back().is_some_and(is_word) || line[m.end()..].chars().next().is_some_and(is_word)) {
            continue;
        }
        let from = line[..m.start()].char_indices().rev().nth(BEFORE - 1).map_or(0, |(i, _)| i);
        // Short lines are shown whole.
        let from = if line.len() <= SHOWN { 0 } else { from };
        let to = line[from..].char_indices().nth(SHOWN).map_or(line.len(), |(i, _)| from + i);
        units += utf16(&line[counted..m.start()]);
        counted = m.start();
        let start = units;
        out.push(Match {
            line: number,
            start: start as u32,
            end: (start + utf16(m.as_str())) as u32,
            preview: line[from..to].to_string(),
            offset: (start - utf16(&line[from..m.start()])) as u32,
            text: m.as_str().to_string(),
        });
    }
}

pub fn search_text(re: &Regex, whole_word: bool, text: &str, room: usize) -> Vec<Match> {
    let mut out = Vec::new();
    for (i, line) in text.split('\n').enumerate() {
        if out.len() >= room {
            break;
        }
        match_line(re, whole_word, line.strip_suffix('\r').unwrap_or(line), i as u32, room, &mut out);
    }
    out
}

/// Searches `root`, handing each file with matches to `found` (from several threads).
pub fn search(root: &Path, query: &Query, cancel: &Arc<AtomicBool>, found: &(dyn Fn(FileMatches) + Sync)) -> AppResult<Summary> {
    let re = compile(query)?;
    let include = globs(&query.include)?;
    let filter = Arc::new(Filter::new(&ListOptions {
        show_hidden: true,
        exclude: query.exclude.clone(),
        root: Some(root.display().to_string()),
        ..Default::default()
    })?);
    let skip: Vec<PathBuf> = query.skip.iter().map(PathBuf::from).collect();
    let [matches, files, large, online] = [const { AtomicUsize::new(0) }; 4];
    let limited = AtomicBool::new(false);

    let mut walk = WalkBuilder::new(root);
    let visible = filter.clone();
    walk.hidden(false)
        .ignore(query.use_ignore_files)
        .git_ignore(query.use_ignore_files)
        .git_exclude(query.use_ignore_files)
        .git_global(false)
        .parents(query.use_ignore_files)
        .follow_links(false)
        .filter_entry(move |e| e.depth() == 0 || visible.visible(e.path(), &e.file_name().to_string_lossy()));
    walk.build_parallel().run(|| {
        Box::new(|entry| {
            if cancel.load(Ordering::Relaxed) || limited.load(Ordering::Relaxed) {
                return WalkState::Quit;
            }
            let Ok(entry) = entry else { return WalkState::Continue };
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                return WalkState::Continue;
            }
            let path = entry.path();
            if !query.include.is_empty() {
                let relative = path.strip_prefix(root).unwrap_or(path).to_string_lossy().replace('\\', "/");
                if !include.is_match(&relative) && !include.is_match(entry.file_name()) {
                    return WalkState::Continue;
                }
            }
            if skip.iter().any(|s| s == path) {
                return WalkState::Continue;
            }
            if let Ok(meta) = entry.metadata() {
                let left_out = if meta.len() > MAX_FILE {
                    Some(&large)
                } else if !query.online_files && super::scan::online_only(&meta) {
                    Some(&online)
                } else {
                    None
                };
                if let Some(count) = left_out {
                    count.fetch_add(1, Ordering::Relaxed);
                    return WalkState::Continue;
                }
            }
            let Ok(bytes) = std::fs::read(path) else { return WalkState::Continue };
            if bytes[..bytes.len().min(SNIFF)].contains(&0) {
                return WalkState::Continue;
            }
            // Only UTF-8 files can be opened and changed as text.
            let Ok(text) = String::from_utf8(bytes) else { return WalkState::Continue };
            let list = search_text(&re, query.whole_word, &text, query.limit);
            if list.is_empty() {
                return WalkState::Continue;
            }
            // Reserve room for these matches, so all threads together stay under the limit.
            let before = matches.fetch_add(list.len(), Ordering::SeqCst);
            let mut list = list;
            if before + list.len() >= query.limit {
                limited.store(true, Ordering::SeqCst);
                list.truncate(query.limit.saturating_sub(before));
            }
            if !list.is_empty() {
                files.fetch_add(1, Ordering::Relaxed);
                found(FileMatches { path: path.display().to_string(), matches: list });
            }
            WalkState::Continue
        })
    });
    Ok(Summary {
        files: files.into_inner(),
        matches: matches.into_inner().min(query.limit),
        too_large: large.into_inner(),
        online: online.into_inner(),
        limited: limited.into_inner(),
        cancelled: cancel.load(Ordering::Relaxed),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    use crate::util::Locked;

    fn query(pattern: &str) -> Query {
        Query {
            pattern: pattern.into(),
            regex: false,
            match_case: false,
            whole_word: false,
            include: vec![],
            exclude: vec![],
            use_ignore_files: true,
            skip: vec![],
            online_files: false,
            limit: 100,
        }
    }

    fn find(q: &Query, text: &str) -> Vec<(u32, u32, u32)> {
        search_text(&compile(q).unwrap(), q.whole_word, text, q.limit).iter().map(|m| (m.line, m.start, m.end)).collect()
    }

    fn run(root: &Path, q: &Query) -> (Vec<String>, Summary) {
        let out = Mutex::new(Vec::new());
        let summary = search(root, q, &Arc::new(AtomicBool::new(false)), &|f| {
            out.locked().push(Path::new(&f.path).strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"))
        })
        .unwrap();
        let mut out = out.into_inner().unwrap();
        out.sort();
        (out, summary)
    }

    #[test]
    fn matches_with_options() {
        assert_eq!(find(&query("a.b"), "xa.b\r\naxb A.B"), vec![(0, 1, 4), (1, 4, 7)]);
        assert_eq!(find(&Query { match_case: true, ..query("a.b") }, "a.b A.B"), vec![(0, 0, 3)]);
        assert_eq!(find(&Query { regex: true, ..query("a.b") }, "axb"), vec![(0, 0, 3)]);
        assert_eq!(find(&Query { whole_word: true, ..query("cat") }, "cat concat cat_ (cat)"), vec![(0, 0, 3), (0, 17, 20)]);
        assert!(compile(&Query { regex: true, ..query("(") }).is_err());
        assert!(find(&Query { regex: true, ..query("x*") }, "abc").is_empty());
    }

    #[test]
    fn columns_are_utf16_and_long_lines_are_cut() {
        assert_eq!(find(&query("x"), "\u{1F600}x"), vec![(0, 2, 3)]);
        let q = query("needle");
        let line = format!("{}needle{}", "é".repeat(1000), "b".repeat(1000));
        let m = &search_text(&compile(&q).unwrap(), false, &line, 10)[0];
        assert_eq!((m.start, m.offset, m.preview.chars().count()), (1000, 940, 300));
        assert!(m.preview.contains("needle"));
        // A file of one long line, as build tools make them.
        let long = "\u{1F600}ab ".repeat(400_000);
        let found = search_text(&compile(&query("ab")).unwrap(), false, &long, 100_000);
        assert_eq!((found.len(), found[99_999].start), (100_000, 99_999 * 5 + 2));
    }

    #[test]
    fn walks_a_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::create_dir_all(root.join("out")).unwrap();
        for (path, text) in [(".gitignore", "out/\n"), ("a.txt", "hello"), ("src/b.ts", "hello hello"), ("out/c.txt", "hello")] {
            std::fs::write(root.join(path), text).unwrap();
        }
        std::fs::write(root.join("bin"), b"hello\0").unwrap();
        let q = query("hello");
        let (files, summary) = run(root, &q);
        assert_eq!(files, ["a.txt", "src/b.ts"]);
        assert_eq!((summary.matches, summary.limited), (3, false));
        assert_eq!(run(root, &Query { use_ignore_files: false, ..q.clone() }).0, ["a.txt", "out/c.txt", "src/b.ts"]);
        assert_eq!(run(root, &Query { include: vec!["*.ts".into()], ..q.clone() }).0, ["src/b.ts"]);
        assert_eq!(run(root, &Query { exclude: vec!["src".into()], ..q.clone() }).0, ["a.txt"]);
        assert_eq!(run(root, &Query { skip: vec![root.join("a.txt").display().to_string()], ..q.clone() }).0, ["src/b.ts"]);
        let (_, summary) = run(root, &Query { limit: 2, ..q });
        assert!(summary.limited && summary.matches <= 2);
    }
}

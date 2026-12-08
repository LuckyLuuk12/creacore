//! Source control through the `git` command-line tool.
//!
//! Using the installed `git` keeps behaviour identical to the terminal:
//! the user's config, hooks, credential helpers and SSH keys all apply.
//! Prompts are disabled (`GIT_TERMINAL_PROMPT=0`) so a missing credential
//! fails instead of hanging; credential managers with their own window
//! (such as Git Credential Manager on Windows) still work.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::error::{AppError, AppResult};

pub fn git_command(cwd: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(cwd)
        .args(["-c", "core.quotepath=off", "-c", "color.ui=false"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Runs git and returns stdout; a non-zero exit becomes an error with stderr.
pub fn run(cwd: &Path, args: &[&str]) -> AppResult<String> {
    let output = git_command(cwd).args(args).output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            AppError::Command("git is not installed or not on PATH".into())
        } else {
            AppError::Io(e)
        }
    })?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Err(AppError::Command(if stderr.is_empty() { stdout } else { stderr }))
    }
}

/// Git prints `/` even on Windows; paths shown in the app use the platform's separator.
fn native_separators(path: &str) -> String {
    path.replace('/', std::path::MAIN_SEPARATOR_STR)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub git_version: Option<String>,
    /// Top-level folder of the repository containing the path, if any.
    pub root: Option<String>,
}

pub fn info(path: &Path) -> RepoInfo {
    let git_version = run(path, &["--version"]).ok().map(|v| v.trim().trim_start_matches("git version ").to_string());
    let root = git_version
        .as_ref()
        .and_then(|_| run(path, &["rev-parse", "--show-toplevel"]).ok())
        .map(|r| native_separators(r.trim()));
    RepoInfo { git_version, root }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// Absolute path.
    pub path: String,
    pub orig_path: Option<String>,
    /// Status letter in the index (staged): M, A, D, R, C, T, U or '.'.
    pub index: char,
    /// Status letter in the working tree: M, D, T, U, '?' or '.'.
    pub worktree: char,
    pub conflict: bool,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub branch: Option<String>,
    pub head: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub changes: Vec<Change>,
    /// Ignored files and folders (a folder stands for everything in it).
    pub ignored: Vec<String>,
}

/// Parses `git status --porcelain=v2 --branch -z`.
pub fn parse_status(root: &Path, raw: &str) -> Status {
    let mut status = Status::default();
    let abs = |p: &str| root.join(native_separators(p)).display().to_string();
    let mut records = raw.split('\0').peekable();
    while let Some(record) = records.next() {
        if record.is_empty() {
            continue;
        }
        if let Some(header) = record.strip_prefix("# ") {
            let (key, value) = header.split_once(' ').unwrap_or((header, ""));
            match key {
                "branch.oid" => status.head = (value != "(initial)").then(|| value.to_string()),
                "branch.head" => status.branch = (value != "(detached)").then(|| value.to_string()),
                "branch.upstream" => status.upstream = Some(value.to_string()),
                "branch.ab" => {
                    for part in value.split(' ') {
                        if let Some(n) = part.strip_prefix('+') {
                            status.ahead = n.parse().unwrap_or(0);
                        } else if let Some(n) = part.strip_prefix('-') {
                            status.behind = n.parse().unwrap_or(0);
                        }
                    }
                }
                _ => {}
            }
            continue;
        }
        let kind = record.chars().next().unwrap_or(' ');
        match kind {
            '1' | '2' | 'u' => {
                // Fields before the path: 1 => 8, 2 => 9, u => 10.
                let fields = match kind {
                    '1' => 8,
                    '2' => 9,
                    _ => 10,
                };
                let mut parts = record.splitn(fields + 1, ' ');
                let _ = parts.next();
                let xy: Vec<char> = parts.next().unwrap_or("..").chars().collect();
                let path = record.splitn(fields + 1, ' ').nth(fields).unwrap_or("");
                let orig_path = if kind == '2' { records.next().map(abs) } else { None };
                status.changes.push(Change {
                    path: abs(path),
                    orig_path,
                    index: *xy.first().unwrap_or(&'.'),
                    worktree: *xy.get(1).unwrap_or(&'.'),
                    conflict: kind == 'u',
                });
            }
            '!' => {
                let path = record[2..].trim_end_matches('/');
                status.ignored.push(abs(path));
            }
            '?' => status.changes.push(Change {
                path: abs(&record[2..]),
                orig_path: None,
                index: '.',
                worktree: '?',
                conflict: false,
            }),
            _ => {}
        }
    }
    status
}

pub fn status(root: &Path) -> AppResult<Status> {
    let raw = run(root, &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--ignored=matching"])?;
    Ok(parse_status(root, &raw))
}

fn relative(root: &Path, paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .map(|p| Path::new(p).strip_prefix(root).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_else(|_| p.clone()))
        .collect()
}

fn run_with_paths(root: &Path, args: &[&str], paths: &[String]) -> AppResult<String> {
    let rel = relative(root, paths);
    let mut all: Vec<&str> = args.to_vec();
    all.push("--");
    all.extend(rel.iter().map(String::as_str));
    run(root, &all)
}

pub fn stage(root: &Path, paths: &[String]) -> AppResult<()> {
    run_with_paths(root, &["add", "-A"], paths).map(|_| ())
}

pub fn unstage(root: &Path, paths: &[String]) -> AppResult<()> {
    // Before the first commit there is no HEAD to restore from.
    if run(root, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        run_with_paths(root, &["restore", "--staged"], paths).map(|_| ())
    } else {
        run_with_paths(root, &["rm", "--cached", "-r", "-q"], paths).map(|_| ())
    }
}

/// Reverts tracked files to the index; untracked files go to the trash.
pub fn discard(root: &Path, tracked: &[String], untracked: &[String]) -> AppResult<()> {
    if !tracked.is_empty() {
        run_with_paths(root, &["restore", "--worktree"], tracked)?;
    }
    if !untracked.is_empty() {
        let paths: Vec<PathBuf> = untracked.iter().map(PathBuf::from).collect();
        crate::project::delete(&paths, false)?;
    }
    Ok(())
}

pub fn commit(root: &Path, message: &str, amend: bool, all: bool) -> AppResult<String> {
    let mut args = vec!["commit", "-m", message];
    if amend {
        args.push("--amend");
    }
    if all {
        args.push("--all");
    }
    run(root, &args)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    pub remote: bool,
    pub current: bool,
    pub upstream: Option<String>,
}

pub fn branches(root: &Path) -> AppResult<Vec<Branch>> {
    let raw = run(root, &["for-each-ref", "--format=%(HEAD)%00%(refname)%00%(refname:short)%00%(upstream:short)", "refs/heads", "refs/remotes"])?;
    Ok(raw
        .lines()
        .filter_map(|line| {
            let mut f = line.split('\0');
            let head = f.next()?;
            let full = f.next()?;
            let name = f.next()?.to_string();
            let upstream = f.next().filter(|u| !u.is_empty()).map(str::to_string);
            if full.ends_with("/HEAD") {
                return None;
            }
            Some(Branch { name, remote: full.starts_with("refs/remotes/"), current: head == "*", upstream })
        })
        .collect())
}

pub fn diff(root: &Path, path: &str, staged: bool) -> AppResult<String> {
    let mut args = vec!["diff", "--no-ext-diff"];
    if staged {
        args.push("--cached");
    }
    let output = run_with_paths(root, &args, &[path.to_string()])?;
    if !output.is_empty() || staged {
        return Ok(output);
    }
    // Untracked: show the whole file as added.
    let rel = relative(root, &[path.to_string()]).remove(0);
    let out = git_command(root).args(["diff", "--no-index", "--", "/dev/null", &rel]).output()?;
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub hash: String,
    pub subject: String,
    pub author: String,
    /// Unix seconds.
    pub date: i64,
}

pub fn log(root: &Path, limit: u32) -> AppResult<Vec<Commit>> {
    let count = format!("-{limit}");
    let raw = match run(root, &["log", &count, "--format=%H%x00%s%x00%an%x00%at"]) {
        Ok(raw) => raw,
        // No commits yet.
        Err(_) => return Ok(Vec::new()),
    };
    Ok(raw
        .lines()
        .filter_map(|line| {
            let mut f = line.split('\0');
            Some(Commit {
                hash: f.next()?.to_string(),
                subject: f.next()?.to_string(),
                author: f.next()?.to_string(),
                date: f.next()?.parse().unwrap_or(0),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_v2() {
        let root = Path::new("/repo");
        let raw = [
            "# branch.oid abc",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +2 -1",
            "1 .M N... 100644 100644 100644 a b src/file name.ts",
            "2 R. N... 100644 100644 100644 a b R100 new.txt",
            "old.txt",
            "? untracked.md",
            "! node_modules/",
            "",
        ]
        .join("\0");
        let status = parse_status(root, &raw);
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!((status.ahead, status.behind), (2, 1));
        assert_eq!(status.changes.len(), 3);
        assert!(status.changes[0].path.ends_with("file name.ts"));
        assert_eq!(status.changes[0].worktree, 'M');
        assert_eq!(status.changes[1].index, 'R');
        assert!(status.changes[1].orig_path.as_deref().unwrap().ends_with("old.txt"));
        assert_eq!(status.changes[2].worktree, '?');
        assert_eq!(status.ignored.len(), 1);
        assert!(status.ignored[0].ends_with("node_modules"));
    }
}

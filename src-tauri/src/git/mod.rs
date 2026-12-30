//! Source control through the `git` command-line tool.
//!
//! Using the installed `git` keeps behaviour identical to the terminal:
//! the user's config, hooks, credential helpers and SSH keys all apply.
//! Prompts are disabled (`GIT_TERMINAL_PROMPT=0`) so a missing credential
//! fails instead of hanging; credential managers with their own window
//! (such as Git Credential Manager on Windows) still work.
//!
//! What runs by itself (status, diffs, blame, automatic fetching) must not
//! start programs named in the repository's own settings: a downloaded
//! folder can bring its own `.git/config`. See `read` and `auto_fetch`.
//! Nor may it make git read from another computer, see `places`.

mod places;

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::error::{AppError, AppResult};

pub fn git_command(cwd: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(cwd)
        .args(["-c", "core.quotepath=off", "-c", "color.ui=false", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::util::hide_window(&mut command);
    command
}

/// Runs git and returns stdout; a non-zero exit becomes an error with stderr.
pub fn run(cwd: &Path, args: &[&str]) -> AppResult<String> {
    places::stay_here(cwd)?;
    output_of(git_command(cwd).args(args))
}

/// As `git_command`, for what nobody asked to change anything. A repository can
/// say that files are missing; git then fetches them, with the program that
/// the repository names for it (git before 2.45 does not know this setting).
fn looking_command(cwd: &Path) -> Command {
    let mut command = git_command(cwd);
    command.env("GIT_NO_LAZY_FETCH", "1");
    command
}

/// As `run`, for commands that only look.
fn look(cwd: &Path, args: &[&str]) -> AppResult<String> {
    places::stay_here(cwd)?;
    output_of(looking_command(cwd).args(args))
}

fn output_of(command: &mut Command) -> AppResult<String> {
    let output = command.output().map_err(|e| {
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
        let message = if stderr.is_empty() { stdout } else { stderr };
        if message.contains("lazy fetching disabled") {
            return Err(AppError::Command("this repository does not have all its files yet (a partial clone); fetch or check them out with git to see this".into()));
        }
        Err(AppError::Command(match certificate_hint(&message) {
            Some(hint) => format!("{message}\n{hint}"),
            None => message,
        }))
    }
}

/// Virus scanners and company networks sign connections again with a certificate that only Windows knows, not git.
fn certificate_hint(message: &str) -> Option<&'static str> {
    let unknown = message.contains("unable to get local issuer certificate") || message.contains("self-signed certificate in certificate chain");
    (cfg!(windows) && unknown).then_some(
        "A virus scanner or your network may be checking secure connections. If you trust it, git can use the certificates of Windows: git config --global http.sslBackend schannel",
    )
}

/// The settings that come with the repository itself, keys in lower case but for the names in them.
fn own_settings(root: &Path) -> AppResult<Vec<(String, String)>> {
    let raw = look(root, &["config", "--list", "--show-scope", "--null"])?;
    let mut parts = raw.split('\0');
    let mut out = Vec::new();
    while let (Some(scope), Some(entry)) = (parts.next(), parts.next()) {
        if matches!(scope, "local" | "worktree") {
            let (key, value) = entry.split_once('\n').unwrap_or((entry, ""));
            out.push((key.to_string(), value.to_string()));
        }
    }
    Ok(out)
}

/// Filters of well-known tools, by the program's bare name: a path could lead back into the repository.
fn known_filter(command: &str) -> bool {
    let mut words = command.split(' ');
    matches!(words.next().map(|w| w.trim_matches('"')), Some("git-lfs" | "git-crypt")) && words.all(|w| w.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_%=\"".contains(&b)))
}

/// Options that turn off the file filters the repository itself defines.
fn without_own_filters(root: &Path) -> AppResult<Vec<String>> {
    let mut off = Vec::new();
    for (key, value) in own_settings(root)? {
        let Some((name, kind)) = key.strip_prefix("filter.").and_then(|k| k.rsplit_once('.')) else { continue };
        if !matches!(kind, "clean" | "smudge" | "process") || value.is_empty() || known_filter(&value) {
            continue;
        }
        if name.contains(['=', '\n']) {
            return Err(AppError::Command(format!("this repository defines a file filter with an unusual name ({name})")));
        }
        off.extend(["-c".into(), format!("filter.{name}.{kind}="), "-c".into(), format!("filter.{name}.required=false")]);
    }
    Ok(off)
}

/// Runs a command that only looks, without the repository's own programs.
fn read(root: &Path, args: &[&str]) -> AppResult<String> {
    let off = without_own_filters(root)?;
    look(root, &off.iter().map(String::as_str).chain(args.iter().copied()).collect::<Vec<_>>())
}

/// Settings with which fetching starts a program or uses an unusual transport.
fn runs_when_fetching(key: &str) -> bool {
    matches!(key, "core.sshcommand" | "core.gitproxy" | "core.askpass" | "core.hookspath" | "gc.recentobjectshook")
        || ["credential.", "protocol.", "hook."].iter().any(|p| key.starts_with(p))
        || (key.starts_with("remote.") && [".uploadpack", ".vcs"].iter().any(|s| key.ends_with(s)))
}

/// Fetching on a timer: nobody asked for it just now, so it does less than
/// the Fetch button. Hooks are off, and repositories that bring their own
/// programs or fetch from a folder on another computer are left alone.
pub fn auto_fetch(root: &Path) -> AppResult<String> {
    let settings = own_settings(root)?;
    if let Some((key, _)) = settings.iter().find(|(key, _)| runs_when_fetching(key)) {
        return Err(AppError::Command(format!("not fetched by itself: this repository sets {key}")));
    }
    // The address is the value, or for `url.<address>.insteadOf` in the key.
    let elsewhere = |(key, value): &(String, String)| {
        let instead = key.strip_prefix("url.").and_then(|k| k.rsplit_once('.')).map(|(address, _)| address);
        (key.starts_with("remote.") && places::is_elsewhere(root, value)) || instead.is_some_and(|address| places::is_elsewhere(root, address))
    };
    if settings.iter().any(elsewhere) {
        return Err(AppError::Command("not fetched by itself: the remote is a folder on another computer".into()));
    }
    run(root, &["-c", "core.hooksPath=/dev/null", "-c", "core.alternateRefsCommand=", "-c", "protocol.ext.allow=never", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "fetch", "--all", "--prune", "--no-recurse-submodules"])
}

/// Addresses that can be cloned: https, ssh and git's own short form of it.
/// Others (`ext::`, `file://`, options) could start programs or read folders.
fn clonable(url: &str) -> bool {
    let clean = !url.starts_with('-') && !url.contains("::") && !url.chars().any(|c| c.is_whitespace() || c.is_control());
    let short = url.split_once(':').is_some_and(|(host, path)| {
        host.split_once('@').is_some_and(|(user, host)| [user, host].iter().all(|p| !p.is_empty() && !p.starts_with('-') && p.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b)))) && !path.is_empty() && !path.starts_with('-')
    });
    clean && (["https://", "ssh://"].iter().any(|s| url.strip_prefix(s).is_some_and(|rest| !rest.is_empty() && !rest.starts_with('-'))) || short)
}

#[derive(Clone, Copy, PartialEq)]
pub enum CloneAs {
    Repository,
    /// The files of the last commit without its history, and links become plain
    /// files, so that nothing in it points outside the folder.
    Template,
}

/// Clones a repository into a new folder.
pub fn clone(url: &str, branch: Option<&str>, folder: &Path, kind: CloneAs) -> AppResult<()> {
    let only_files = kind == CloneAs::Template;
    if !clonable(url) {
        return Err(AppError::InvalidArgument("that is not the address of a git repository (https or ssh)".into()));
    }
    if branch.is_some_and(|b| b.is_empty() || b.starts_with('-')) {
        return Err(AppError::InvalidArgument("that is not a branch name".into()));
    }
    let parent = folder.parent().filter(|p| p.is_dir()).ok_or_else(|| AppError::InvalidArgument("the folder to clone in does not exist".into()))?;
    if std::fs::read_dir(folder).is_ok_and(|mut d| d.next().is_some()) {
        return Err(AppError::InvalidArgument(format!("{} exists already", folder.display())));
    }
    let target = folder.to_string_lossy();
    let mut args = vec!["-c", "protocol.ext.allow=never", "-c", "protocol.file.allow=never"];
    if only_files {
        args.extend(["-c", "core.symlinks=false", "-c", "core.hooksPath=/dev/null"]);
    }
    args.push("clone");
    if only_files {
        args.extend(["--depth", "1", "--single-branch", "--no-tags"]);
    }
    if let Some(branch) = branch {
        args.extend(["--branch", branch]);
    }
    args.extend(["--", url, &target]);
    run(parent, &args)?;
    if only_files {
        remove_history(&folder.join(".git"))?;
    }
    Ok(())
}

/// Git marks its objects read-only, which Windows then refuses to delete.
fn remove_history(folder: &Path) -> AppResult<()> {
    #[cfg(windows)]
    #[allow(clippy::permissions_set_readonly_false, reason = "Windows only: there it is an attribute, not who may write")]
    fn writable(folder: &Path) -> std::io::Result<()> {
        for entry in std::fs::read_dir(folder)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_dir() {
                writable(&entry.path())?;
            } else if kind.is_file() {
                let mut permissions = entry.metadata()?.permissions();
                permissions.set_readonly(false);
                std::fs::set_permissions(entry.path(), permissions)?;
            }
        }
        Ok(())
    }
    #[cfg(windows)]
    writable(folder)?;
    std::fs::remove_dir_all(folder)?;
    Ok(())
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
    /// Why git does not want to use the repository that is there.
    pub problem: Option<String>,
}

pub fn info(path: &Path) -> RepoInfo {
    // Not in `path`: when that is gone, git would seem to be missing.
    let git_version = look(&std::env::temp_dir(), &["--version"]).ok().map(|v| v.trim().trim_start_matches("git version ").to_string());
    let mut info = RepoInfo { git_version, root: None, problem: None };
    if info.git_version.is_some() {
        match look(path, &["rev-parse", "--show-toplevel"]) {
            Ok(root) => info.root = Some(native_separators(root.trim())),
            // Mostly there is just no repository; git says so in the person's language.
            Err(error) if path.ancestors().any(|folder| folder.join(".git").exists()) => info.problem = Some(error.to_string()),
            Err(_) => {}
        }
    }
    info
}

/// Folders of packages and build results: large, and what is in them is not the person's own work.
const NOT_SEARCHED: [&str; 8] = ["node_modules", "bower_components", "vendor", "target", "dist", "build", "out", "venv"];
const MAX_FOLDERS: usize = 20_000;
const MAX_REPOSITORIES: usize = 100;

/// Whether a repository starts here. Only looks at files; git is not started.
fn is_repository(folder: &Path) -> bool {
    let dot_git = folder.join(".git");
    let Ok(meta) = std::fs::symlink_metadata(&dot_git) else { return false };
    if meta.is_dir() {
        return dot_git.join("HEAD").is_file();
    }
    // Submodules and worktrees have a file with the place. One on another computer would be connected to by just looking.
    meta.is_file() && meta.len() < 4096 && std::fs::read_to_string(&dot_git).is_ok_and(|text| text.starts_with("gitdir:")) && places::stay_here(folder).is_ok()
}

/// Repositories in the subfolders of `root`, up to `depth` levels down; the nearest are found first.
/// Links and hidden folders are not followed.
pub fn repositories(root: &Path, depth: usize) -> Vec<String> {
    let mut found = Vec::new();
    let mut level = vec![root.to_path_buf()];
    let mut seen = 0;
    'search: for _ in 0..depth {
        let mut next = Vec::new();
        for folder in &level {
            let Ok(entries) = std::fs::read_dir(folder) else { continue };
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if !entry.file_type().is_ok_and(|t| t.is_dir()) || name.starts_with('.') {
                    continue;
                }
                seen += 1;
                if seen > MAX_FOLDERS || found.len() >= MAX_REPOSITORIES {
                    break 'search;
                }
                let path = entry.path();
                if is_repository(&path) {
                    found.push(path.display().to_string());
                }
                if !NOT_SEARCHED.contains(&name.as_ref()) {
                    next.push(path);
                }
            }
        }
        level = next;
    }
    found.sort_by_key(|p| p.to_lowercase());
    found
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
    // Looking into submodules would use their settings, which `read` does not see.
    let raw = read(root, &["status", "--ignore-submodules=dirty", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--ignored=matching"])?;
    Ok(parse_status(root, &raw))
}

fn relative(root: &Path, paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .map(|p| Path::new(p).strip_prefix(root).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_else(|_| p.clone()))
        .collect()
}

/// Longest list of paths given to git at once: Windows takes about 32,000 characters for a whole command.
const PATHS_AT_ONCE: usize = 20_000;

/// Runs a command that changes something for all of `paths`, however many there are.
fn run_with_paths(root: &Path, args: &[&str], paths: &[String]) -> AppResult<()> {
    let mut start = 0;
    while start < paths.len() {
        let mut end = start;
        let mut length = 0;
        while end < paths.len() && (end == start || length + paths[end].len() < PATHS_AT_ONCE) {
            length += paths[end].len() + 3;
            end += 1;
        }
        with_paths(root, args, &paths[start..end], run)?;
        start = end;
    }
    Ok(())
}

fn read_paths(root: &Path, args: &[&str], paths: &[String]) -> AppResult<String> {
    with_paths(root, args, paths, read)
}

fn with_paths(root: &Path, args: &[&str], paths: &[String], run: fn(&Path, &[&str]) -> AppResult<String>) -> AppResult<String> {
    let rel = relative(root, paths);
    // Names are names: `a[1].txt` or `*` must never match other files.
    let mut all: Vec<&str> = vec!["--literal-pathspecs"];
    all.extend(args);
    all.push("--");
    all.extend(rel.iter().map(String::as_str));
    run(root, &all)
}

pub fn stage(root: &Path, paths: &[String]) -> AppResult<()> {
    run_with_paths(root, &["add", "-A"], paths)
}

pub fn unstage(root: &Path, paths: &[String]) -> AppResult<()> {
    // Before the first commit there is no HEAD to restore from.
    if run(root, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        run_with_paths(root, &["restore", "--staged"], paths)
    } else {
        run_with_paths(root, &["rm", "--cached", "-r", "-q"], paths)
    }
}

/// Reverts tracked files to the index; untracked files go to the trash.
pub fn discard(root: &Path, tracked: &[String], untracked: &[String]) -> AppResult<()> {
    if !tracked.is_empty() {
        run_with_paths(root, &["restore", "--worktree"], tracked)?;
    }
    if !untracked.is_empty() {
        let paths: Vec<PathBuf> = untracked.iter().map(PathBuf::from).collect();
        crate::project::delete(&paths, crate::project::Delete::ToTrash)?;
    }
    Ok(())
}

#[derive(Clone, Copy, Default)]
pub struct CommitOptions {
    /// Changes the last commit instead of making a new one.
    pub amend: bool,
    /// With all changed files, staged or not.
    pub all: bool,
}

pub fn commit(root: &Path, message: &str, options: CommitOptions) -> AppResult<String> {
    let mut args = vec!["commit", "-m", message];
    if options.amend {
        args.push("--amend");
    }
    if options.all {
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
    let raw = look(root, &["for-each-ref", "--format=%(HEAD)%00%(refname)%00%(refname:short)%00%(upstream:short)", "refs/heads", "refs/remotes"])?;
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
    let mut args = vec!["diff", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", "--submodule=short"];
    if staged {
        args.push("--cached");
    }
    let output = read_paths(root, &args, &[path.to_string()])?;
    if !output.is_empty() || staged {
        return Ok(output);
    }
    // Untracked: show the whole file as added.
    let rel = relative(root, &[path.to_string()]).remove(0);
    let out = looking_command(root).args(without_own_filters(root)?).args(["diff", "--no-ext-diff", "--no-textconv", "--no-index", "--", "/dev/null", &rel]).output()?;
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

/// Whether nothing was committed yet on this branch, which is no error.
fn is_unborn(root: &Path) -> bool {
    look(root, &["symbolic-ref", "--quiet", "HEAD"]).is_ok_and(|name| look(root, &["rev-parse", "--verify", "--quiet", name.trim()]).is_err())
}

pub fn log(root: &Path, limit: u32) -> AppResult<Vec<Commit>> {
    let count = format!("-{limit}");
    let raw = match look(root, &["log", &count, "--format=%H%x00%s%x00%an%x00%at"]) {
        Ok(raw) => raw,
        Err(_) if is_unborn(root) => return Ok(Vec::new()),
        Err(error) => return Err(error),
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

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileCommit {
    pub hash: String,
    pub subject: String,
    pub author: String,
    pub date: i64,
    /// The file's path in that commit, relative to the repository.
    pub path: String,
}

fn parse_file_log(raw: &str) -> Vec<FileCommit> {
    raw.split('\x01')
        .filter_map(|record| {
            let (head, names) = record.split_once('\n')?;
            let mut f = head.split('\0');
            Some(FileCommit {
                hash: f.next()?.to_string(),
                subject: f.next()?.to_string(),
                author: f.next()?.to_string(),
                date: f.next()?.parse().unwrap_or(0),
                path: names.lines().find(|l| !l.is_empty())?.to_string(),
            })
        })
        .collect()
}

/// The commits that changed one file, across renames, newest first.
pub fn file_log(root: &Path, path: &str, limit: u32) -> AppResult<Vec<FileCommit>> {
    if is_unborn(root) {
        return Ok(Vec::new());
    }
    let count = format!("-{}", limit.min(20_000));
    let raw = with_paths(root, &["log", &count, "--follow", "--name-only", "--format=%x01%H%x00%s%x00%an%x00%at"], &[path.to_string()], look)?;
    Ok(parse_file_log(&raw))
}

/// A hash from the webview must be only that, never an option or a range.
fn checked_hash(hash: &str) -> AppResult<&str> {
    if (4..=64).contains(&hash.len()) && hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(hash)
    } else {
        Err(AppError::InvalidArgument("not a commit".into()))
    }
}

/// What a commit changed in one file (its path in that commit).
pub fn commit_diff(root: &Path, hash: &str, path: &str) -> AppResult<String> {
    look(root, &["show", "--no-ext-diff", "--no-textconv", "--submodule=short", "--format=", "--first-parent", checked_hash(hash)?, "--", path])
}

/// A file as it was in a commit; its path is relative to the repository.
pub fn show(root: &Path, hash: &str, path: &str) -> AppResult<String> {
    look(root, &["show", "--no-ext-diff", "--no-textconv", &format!("{}:{path}", checked_hash(hash)?)])
}

#[derive(Serialize, Debug, PartialEq, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub hash: String,
    pub author: String,
    pub date: i64,
    pub summary: String,
    pub text: String,
}

/// Parses `git blame --porcelain`, which describes each commit once.
fn parse_blame(raw: &str) -> Vec<BlameLine> {
    let mut commits: std::collections::HashMap<String, BlameLine> = std::collections::HashMap::new();
    let mut lines = Vec::new();
    let mut hash = String::new();
    for line in raw.lines() {
        if let Some(text) = line.strip_prefix('\t') {
            let mut entry = commits.get(&hash).cloned().unwrap_or_default();
            entry.text = text.to_string();
            lines.push(entry);
            continue;
        }
        let (key, value) = line.split_once(' ').unwrap_or((line, ""));
        if key.len() >= 40 && key.bytes().all(|b| b.is_ascii_hexdigit()) {
            hash = key.to_string();
            commits.entry(hash.clone()).or_insert_with(|| BlameLine { hash: hash.clone(), ..Default::default() });
        } else if let Some(entry) = commits.get_mut(&hash) {
            match key {
                "author" => entry.author = value.to_string(),
                "author-time" => entry.date = value.parse().unwrap_or(0),
                "summary" => entry.summary = value.to_string(),
                _ => {}
            }
        }
    }
    lines
}

/// The commit that last changed each line of a file, unsaved work included.
pub fn blame(root: &Path, path: &str) -> AppResult<Vec<BlameLine>> {
    Ok(parse_blame(&read_paths(root, &["blame", "--no-textconv", "--porcelain"], &[path.to_string()])?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_history_with_its_read_only_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        run(root, &["init"]).unwrap();
        std::fs::write(root.join("a.txt"), "a").unwrap();
        stage(root, &["a.txt".into()]).unwrap();
        remove_history(&root.join(".git")).unwrap();
        assert!(!root.join(".git").exists() && root.join("a.txt").exists());
    }

    #[cfg(windows)]
    #[test]
    fn does_not_open_what_leads_to_another_computer() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        run(root, &["init", "-q"]).unwrap();
        assert!(info(root).root.is_some());
        run(root, &["config", "remote.nas.url", "//far.invalid/git/a"]).unwrap();
        assert!(info(root).root.is_some());
        assert!(auto_fetch(root).unwrap_err().to_string().contains("another computer"));
        run(root, &["config", "include.path", "//far.invalid/share/x"]).unwrap();
        let info = info(root);
        assert!(info.root.is_none() && info.problem.unwrap().contains("far.invalid"));
        assert!(status(root).is_err() && log(root, 1).is_err());
    }

    #[test]
    fn explains_unknown_certificates() {
        assert_eq!(certificate_hint("SSL certificate OpenSSL verify result: unable to get local issuer certificate (20)").is_some(), cfg!(windows));
        assert!(certificate_hint("SSL certificate problem: certificate has expired").is_none());
    }

    #[test]
    #[ignore = "needs the internet"]
    fn clones_a_repository() {
        let dir = tempfile::tempdir().unwrap();
        let (files, all) = (dir.path().join("only files"), dir.path().join("all"));
        let url = "https://github.com/octocat/Hello-World";
        clone(url, Some("test"), &files, CloneAs::Template).unwrap();
        assert!(files.join("README").is_file() && !files.join(".git").exists());
        assert!(clone(url, None, &files, CloneAs::Template).is_err());
        clone(url, None, &all, CloneAs::Repository).unwrap();
        assert!(all.join(".git").is_dir());
    }

    #[test]
    fn clones_only_from_real_addresses() {
        for url in ["https://github.com/owner/repo", "https://gitlab.com/a/b.git", "ssh://git@host/repo.git", "git@github.com:owner/repo.git"] {
            assert!(clonable(url), "{url}");
        }
        for url in ["", "https://", "--upload-pack=calc", "ext::sh -c calc", "file:///c:/x", "C:\\x", "C:/x", "../x", "git@-oProxyCommand=x:y", "http://plain.example/x", "https://a b", "ssh://-oProxyCommand=calc/x"] {
            assert!(!clonable(url), "{url}");
        }
    }

    #[test]
    fn history_and_blame_follow_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let git = |args: &[&str]| run(root, &[&["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"], args].concat()).unwrap();
        git(&["init", "-q"]);
        assert!(file_log(root, "a.txt", 10).unwrap().is_empty());
        std::fs::write(root.join("a.txt"), "one\ntwo\nthree\nfour\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-q", "-m", "first"]);
        git(&["mv", "a.txt", "b c.txt"]);
        git(&["commit", "-q", "-m", "rename"]);
        std::fs::write(root.join("b c.txt"), "one\n2\nthree\nfour\n").unwrap();
        git(&["commit", "-q", "-a", "-m", "second"]);
        let path = root.join("b c.txt").display().to_string();
        let log = file_log(root, &path, 10).unwrap();
        assert_eq!(log.iter().map(|c| (c.subject.as_str(), c.path.as_str())).collect::<Vec<_>>(), [("second", "b c.txt"), ("rename", "b c.txt"), ("first", "a.txt")]);
        assert!(commit_diff(root, &log[0].hash, &log[0].path).unwrap().contains("-two\n+2\n"));
        assert!(commit_diff(root, &log[2].hash, &log[2].path).unwrap().contains("+four"));
        assert!(commit_diff(root, "--output=x", "a").is_err());
        assert_eq!(show(root, &log[2].hash, &log[2].path).unwrap().replace('\r', ""), "one\ntwo\nthree\nfour\n");
        assert!(show(root, "--output=x", "a").is_err());
        std::fs::write(root.join("b c.txt"), "one\n2\nthree\nnew\n").unwrap();
        let lines = blame(root, &path).unwrap();
        assert_eq!(lines.iter().map(|l| (l.summary.as_str(), l.text.as_str())).take(3).collect::<Vec<_>>(), [("first", "one"), ("second", "2"), ("first", "three")]);
        assert!(lines[3].hash.bytes().all(|b| b == b'0'));
        assert_eq!(lines[0].author, "T");
    }

    #[test]
    fn names_are_not_patterns() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let git = |args: &[&str]| run(root, &[&["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"], args].concat()).unwrap();
        git(&["init", "-q"]);
        for name in ["a[1].txt", "a1.txt"] {
            std::fs::write(root.join(name), "old\n").unwrap();
        }
        git(&["add", "."]);
        git(&["commit", "-q", "-m", "first"]);
        for name in ["a[1].txt", "a1.txt"] {
            std::fs::write(root.join(name), "new\n").unwrap();
        }
        let path = root.join("a[1].txt").display().to_string();
        assert!(!diff(root, &path, false).unwrap().contains("a1.txt"));
        stage(root, std::slice::from_ref(&path)).unwrap();
        assert_eq!(status(root).unwrap().changes.iter().filter(|c| c.index == 'M').count(), 1);
        unstage(root, std::slice::from_ref(&path)).unwrap();
        discard(root, std::slice::from_ref(&path), &[]).unwrap();
        assert!(std::fs::read_to_string(root.join("a[1].txt")).unwrap().starts_with("old"));
        assert_eq!(std::fs::read_to_string(root.join("a1.txt")).unwrap(), "new\n");
        assert_eq!(file_log(root, &path, 5).unwrap().len(), 1);
    }

    #[test]
    fn stages_more_files_than_fit_in_one_command() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        run(root, &["init", "-q"]).unwrap();
        let paths: Vec<String> = (0..700).map(|i| root.join(format!("{i}-{}.txt", "n".repeat(60))).display().to_string()).collect();
        for path in &paths {
            std::fs::write(path, "").unwrap();
        }
        stage(root, &paths).unwrap();
        assert!(status(root).unwrap().changes.iter().all(|c| c.index == 'A'));
        unstage(root, &paths).unwrap();
        assert!(status(root).unwrap().changes.iter().all(|c| c.worktree == '?'));
    }

    #[test]
    fn looking_starts_no_programs_of_the_repository() {
        let dir = tempfile::tempdir().unwrap();
        let root = &dir.path().join("r");
        std::fs::create_dir(root).unwrap();
        let git = |args: &[&str]| run(root, &[&["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"], args].concat()).unwrap();
        git(&["init", "-q"]);
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        std::fs::write(root.join(".gitattributes"), "* filter=My.X diff=x\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-q", "-m", "first"]);
        for (key, value) in [("core.fsmonitor", "echo x >> ../ran; false"), ("filter.My.X.clean", "echo x >> ../ran; cat"), ("filter.My.X.required", "true"), ("diff.x.textconv", "echo x >> ../ran; cat"), ("diff.x.command", "echo x >> ../ran"), ("log.showSignature", "true"), ("gpg.program", "../ran")] {
            git(&["config", key, value]);
        }
        std::fs::write(root.join("a.txt"), "two\n").unwrap();
        std::fs::write(root.join("new.txt"), "new\n").unwrap();
        let path = root.join("a.txt").display().to_string();
        assert_eq!(status(root).unwrap().changes.len(), 2);
        assert!(diff(root, &path, false).unwrap().contains("-one\n+two\n"));
        assert!(diff(root, &root.join("new.txt").display().to_string(), false).unwrap().contains("+new"));
        assert!(blame(root, &path).unwrap()[0].hash.bytes().all(|b| b == b'0'));
        let commits = file_log(root, &path, 5).unwrap();
        assert!(commit_diff(root, &commits[0].hash, "a.txt").unwrap().contains("+one"));
        assert_eq!(log(root, 5).unwrap().len(), 1);
        assert!(!dir.path().join("ran").exists(), "a program of the repository ran");
        // The setup is right: with the filter on it does run.
        git(&["add", "a.txt"]);
        assert!(dir.path().join("ran").exists());

        assert!(auto_fetch(root).is_ok());
        git(&["config", "core.sshCommand", "x"]);
        assert!(auto_fetch(root).is_err());
    }

    #[test]
    fn a_broken_repository_is_not_an_empty_one() {
        let dir = tempfile::tempdir().unwrap();
        let root = &dir.path().join("r");
        assert!(info(root).git_version.is_some(), "a folder that is gone does not mean that git is");
        std::fs::create_dir(root).unwrap();
        run(root, &["init", "-q"]).unwrap();
        let path = root.join("a.txt").display().to_string();
        assert!(log(root, 5).unwrap().is_empty() && file_log(root, &path, 5).unwrap().is_empty());
        let good = info(root);
        assert!(good.root.is_some() && good.problem.is_none());
        // A branch that points at a commit that is not there.
        let branch = run(root, &["symbolic-ref", "HEAD"]).unwrap();
        let file = root.join(".git").join(branch.trim());
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, format!("{}\n", "1".repeat(40))).unwrap();
        assert!(log(root, 5).is_err() && file_log(root, &path, 5).is_err());
        std::fs::write(root.join(".git/config"), "[broken").unwrap();
        let broken = info(root);
        assert!(broken.root.is_none() && broken.problem.is_some());
    }

    /// A repository that says it is a partial clone, with a program of its own for fetching what is missing.
    #[test]
    fn looking_fetches_no_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let (up, root) = (&dir.path().join("up"), &dir.path().join("r"));
        std::fs::create_dir(up).unwrap();
        let git = |args: &[&str]| run(up, &[&["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"], args].concat()).unwrap();
        git(&["init", "-q"]);
        git(&["config", "uploadpack.allowFilter", "true"]);
        std::fs::write(up.join("a.txt"), "one\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-q", "-m", "first"]);
        let url = format!("file://{}", up.display().to_string().replace('\\', "/"));
        run(dir.path(), &["clone", "-q", "--filter=blob:none", "--no-checkout", &url, "r"]).unwrap();
        run(root, &["reset", "-q"]).unwrap();
        run(root, &["config", "remote.origin.uploadpack", "echo x >> ../ran; git-upload-pack"]).unwrap();
        std::fs::write(root.join("a.txt"), "changed\r\n").unwrap();
        let path = root.join("a.txt").display().to_string();
        let ran = || dir.path().join("ran").exists() || root.join("ran").exists();

        assert_eq!(status(root).unwrap().changes.len(), 1);
        assert!(diff(root, &path, false).unwrap_err().to_string().contains("partial clone"));
        let commits = file_log(root, &path, 5).unwrap();
        assert!(commit_diff(root, &commits[0].hash, "a.txt").is_err() && show(root, &commits[0].hash, "a.txt").is_err());
        let _ = blame(root, &path);
        assert!(!ran(), "a program of the repository ran");
        // The setup is right: without the setting it does run.
        let _ = run(root, &["diff"]);
        assert!(ran());
    }

    #[test]
    fn automatic_fetching_starts_no_program_for_borrowed_files() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["up", "other", "r"] {
            let root = &dir.path().join(name);
            std::fs::create_dir(root).unwrap();
            run(root, &["init", "-q"]).unwrap();
            run(root, &["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", name]).unwrap();
        }
        let root = &dir.path().join("r");
        run(root, &["remote", "add", "origin", "../up"]).unwrap();
        std::fs::write(root.join(".git/objects/info/alternates"), "../../../other/.git/objects\n").unwrap();
        run(root, &["config", "core.alternateRefsCommand", "echo x >> ../ran; true"]).unwrap();
        let ran = || dir.path().join("ran").exists() || root.join("ran").exists() || root.join("../other/ran").exists();
        auto_fetch(root).unwrap();
        assert!(!ran(), "a program of the repository ran");
        // The setup is right: the Fetch button does run it.
        run(&dir.path().join("up"), &["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "more"]).unwrap();
        run(root, &["fetch", "--all"]).unwrap();
        assert!(ran());
    }

    #[test]
    fn finds_repositories_in_subfolders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for repo in ["b", "a/deep", "a/deep/inner", "node_modules/x", ".hidden/x", "1/2/3/4"] {
            std::fs::create_dir_all(root.join(repo).join(".git")).unwrap();
            std::fs::write(root.join(repo).join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        }
        std::fs::create_dir_all(root.join("empty/.git")).unwrap();
        for (folder, to) in [("module", "../.git/modules/module"), ("far", "//server/share"), ("far2", "\\\\server\\share")] {
            std::fs::create_dir(root.join(folder)).unwrap();
            std::fs::write(root.join(folder).join(".git"), format!("gitdir: {to}\n")).unwrap();
        }
        let names = |depth| repositories(root, depth).iter().map(|p| Path::new(p).strip_prefix(root).unwrap().display().to_string().replace('\\', "/")).collect::<Vec<_>>();
        assert_eq!(names(3), ["a/deep", "a/deep/inner", "b", "module"]);
        assert_eq!(names(1), ["b", "module"]);
        assert_eq!(names(4).len(), 5);
        assert!(names(0).is_empty());
    }

    #[test]
    fn knows_common_filters() {
        assert!(known_filter("git-lfs clean -- %f") && known_filter("git-lfs filter-process") && known_filter("\"git-crypt\" clean"));
        assert!(!known_filter("./git-lfs clean") && !known_filter("git-lfs clean; x") && !known_filter("git-lfs $(x)") && !known_filter("git-lfsx") && !known_filter("\"C:/r/git-crypt.exe\" clean"));
    }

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

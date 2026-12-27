//! Source control commands; see `crate::git`.

use std::path::PathBuf;

use crate::error::{AppError, AppResult};
use crate::git::{self, BlameLine, Branch, Commit, FileCommit, RepoInfo, Status};

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn git_info(path: String) -> AppResult<RepoInfo> {
    blocking(move || Ok(git::info(&PathBuf::from(path)))).await
}

/// Repositories in subfolders, at most `depth` levels down.
#[tauri::command]
pub async fn git_repositories(path: String, depth: usize) -> AppResult<Vec<String>> {
    blocking(move || Ok(git::repositories(&PathBuf::from(path), depth.min(8)))).await
}

#[tauri::command]
pub async fn git_status(root: String) -> AppResult<Status> {
    blocking(move || git::status(&PathBuf::from(root))).await
}

#[tauri::command]
pub async fn git_stage(root: String, paths: Vec<String>) -> AppResult<()> {
    blocking(move || git::stage(&PathBuf::from(root), &paths)).await
}

#[tauri::command]
pub async fn git_unstage(root: String, paths: Vec<String>) -> AppResult<()> {
    blocking(move || git::unstage(&PathBuf::from(root), &paths)).await
}

#[tauri::command]
pub async fn git_discard(root: String, tracked: Vec<String>, untracked: Vec<String>) -> AppResult<()> {
    blocking(move || git::discard(&PathBuf::from(root), &tracked, &untracked)).await
}

#[tauri::command]
pub async fn git_commit(root: String, message: String, amend: bool, all: bool) -> AppResult<String> {
    blocking(move || git::commit(&PathBuf::from(root), &message, amend, all)).await
}

#[tauri::command]
pub async fn git_branches(root: String) -> AppResult<Vec<Branch>> {
    blocking(move || git::branches(&PathBuf::from(root))).await
}

#[tauri::command]
pub async fn git_diff(root: String, path: String, staged: bool) -> AppResult<String> {
    blocking(move || git::diff(&PathBuf::from(root), &path, staged)).await
}

#[tauri::command]
pub async fn git_log(root: String, limit: u32) -> AppResult<Vec<Commit>> {
    blocking(move || git::log(&PathBuf::from(root), limit)).await
}

#[tauri::command]
pub async fn git_file_log(root: String, path: String, limit: u32) -> AppResult<Vec<FileCommit>> {
    blocking(move || git::file_log(&PathBuf::from(root), &path, limit)).await
}

#[tauri::command]
pub async fn git_commit_diff(root: String, hash: String, path: String) -> AppResult<String> {
    blocking(move || git::commit_diff(&PathBuf::from(root), &hash, &path)).await
}

#[tauri::command]
pub async fn git_show(root: String, hash: String, path: String) -> AppResult<String> {
    blocking(move || git::show(&PathBuf::from(root), &hash, &path)).await
}

#[tauri::command]
pub async fn git_blame(root: String, path: String) -> AppResult<Vec<BlameLine>> {
    blocking(move || git::blame(&PathBuf::from(root), &path)).await
}

/// Remote and branch operations with a fixed set of verbs, so the webview
/// cannot run arbitrary git commands.
#[tauri::command]
pub async fn git_remote(root: String, action: String, branch: Option<String>) -> AppResult<String> {
    blocking(move || {
        let root = PathBuf::from(root);
        if action == "autoFetch" {
            return git::auto_fetch(&root);
        }
        // A name that starts with a dash would be read as an option.
        if branch.as_deref().is_some_and(|b| b.is_empty() || b.starts_with('-')) {
            return Err(AppError::InvalidArgument("that is not a branch name".into()));
        }
        let args: Vec<String> = match action.as_str() {
            "fetch" => vec!["fetch".into(), "--all".into(), "--prune".into()],
            "pull" => vec!["pull".into(), "--ff-only".into()],
            "pullRebase" => vec!["pull".into(), "--rebase".into()],
            "push" => vec!["push".into()],
            "publish" => vec!["push".into(), "--set-upstream".into(), "origin".into(), branch.ok_or_else(|| AppError::InvalidArgument("branch required".into()))?],
            // The last part tells git that this is a branch, not a file with the same name.
            "checkout" => vec!["checkout".into(), branch.ok_or_else(|| AppError::InvalidArgument("branch required".into()))?, "--".into()],
            "createBranch" => vec!["checkout".into(), "-b".into(), branch.ok_or_else(|| AppError::InvalidArgument("branch required".into()))?],
            "init" => vec!["init".into()],
            "stash" => vec!["stash".into(), "push".into(), "--include-untracked".into()],
            "stashPop" => vec!["stash".into(), "pop".into()],
            other => return Err(AppError::InvalidArgument(format!("unknown git action {other}"))),
        };
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        git::run(&root, &refs)
    })
    .await
}

/// Clones a repository into a new folder.
#[tauri::command]
pub async fn git_clone(url: String, folder: String) -> AppResult<()> {
    blocking(move || git::clone(&url, None, &PathBuf::from(folder), false)).await
}

/// Gets the files of a repository, without its history, in a temporary folder. The caller deletes it.
#[tauri::command]
pub async fn git_download(url: String, branch: Option<String>) -> AppResult<String> {
    blocking(move || {
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
        let time = std::time::UNIX_EPOCH.elapsed().map_or(0, |d| d.as_millis());
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let folder = std::env::temp_dir().join(format!("creacore-template-{}-{time}-{n}", std::process::id()));
        git::clone(&url, branch.as_deref(), &folder, true)?;
        Ok(folder.display().to_string())
    })
    .await
}

#[derive(serde::Serialize)]
pub struct Remote {
    name: String,
    url: String,
}

/// Remotes with their fetch URL.
#[tauri::command]
pub async fn git_remotes(root: String) -> AppResult<Vec<Remote>> {
    blocking(move || {
        let out = git::run(&PathBuf::from(root), &["remote", "-v"])?;
        let mut remotes: Vec<Remote> = Vec::new();
        for line in out.lines() {
            let mut parts = line.split_whitespace();
            if let (Some(name), Some(url), Some("(fetch)")) = (parts.next(), parts.next(), parts.next()) {
                remotes.push(Remote { name: name.into(), url: url.into() });
            }
        }
        Ok(remotes)
    })
    .await
}

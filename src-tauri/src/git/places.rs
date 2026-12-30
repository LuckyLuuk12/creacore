//! Whether git would leave this computer just by looking at a repository.
//!
//! A repository can name places for git to read: settings to include, a
//! folder with its history, more objects. On Windows such a place can be on
//! another computer, where Windows then signs in by itself (docs/decisions/0065).
//! So the files that name them are read here first, before git runs.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};
use crate::guard::server_of;

/// Files that name each other could go on forever.
const MOST_FILES: usize = 500;

/// Fails when git would read something on another computer in `folder`. The
/// computer that `folder` itself is on was allowed when it was opened.
pub fn stay_here(folder: &Path) -> AppResult<()> {
    // Only Windows has paths to other computers.
    if cfg!(windows) { check(folder) } else { Ok(()) }
}

/// Whether the address of a remote is a folder on a computer other than the one `root` is on.
pub fn is_elsewhere(root: &Path, url: &str) -> bool {
    let path = match url.strip_prefix("file://") {
        Some(rest) if rest.starts_with("//") => rest.to_string(),
        // `file:///C:/folder`
        Some(rest) if rest.starts_with('/') => return false,
        Some(rest) => format!("//{rest}"),
        None => url.to_string(),
    };
    cfg!(windows) && server_of(&path).is_some_and(|server| !servers(root).contains(&server))
}

/// The computers `folder` is on: by its path, and by where a drive letter or a link leads.
fn servers(folder: &Path) -> Vec<String> {
    [folder.to_path_buf(), real(folder)].iter().filter_map(|p| server_of(&p.to_string_lossy())).collect()
}

/// Without links, written as usual: `..` means nothing after `\\?\`.
fn real(folder: &Path) -> PathBuf {
    let Ok(real) = std::fs::canonicalize(folder) else { return folder.to_path_buf() };
    let text = real.to_string_lossy();
    match (text.strip_prefix(r"\\?\UNC\"), text.strip_prefix(r"\\?\")) {
        (Some(rest), _) => format!(r"\\{rest}").into(),
        (None, Some(rest)) => rest.into(),
        _ => real,
    }
}

fn check(folder: &Path) -> AppResult<()> {
    let mut look = Look { allowed: servers(folder), seen: HashSet::new() };
    let real = real(folder);
    // Git goes up until it finds a repository. All are looked at, as it may pass over a broken one.
    for folder in folder.ancestors().chain(real.ancestors()) {
        look.dot_git(&folder.join(".git"))?;
        // A folder can also be one without files (a bare repository).
        if folder.join("HEAD").is_file() {
            look.git_folder(folder)?;
        }
    }
    Ok(())
}

struct Look {
    allowed: Vec<String>,
    seen: HashSet<PathBuf>,
}

impl Look {
    /// Whether `path` was not looked at yet.
    fn new_here(&mut self, path: &Path) -> AppResult<bool> {
        if self.seen.len() >= MOST_FILES {
            return Err(AppError::Command("this repository refers to too many other places".into()));
        }
        Ok(self.seen.insert(path.to_path_buf()))
    }

    /// The place `text` names, seen from `folder`.
    fn place(&self, folder: &Path, text: &str) -> AppResult<PathBuf> {
        match server_of(text) {
            Some(server) if !self.allowed.contains(&server) => {
                let shown: String = text.chars().filter(|c| !c.is_control()).take(200).collect();
                Err(AppError::Command(format!("this repository was not opened: it makes git read \"{shown}\", which is on another computer")))
            }
            _ => Ok(folder.join(text)),
        }
    }

    /// A folder, or for submodules and worktrees a file that says where it is.
    fn dot_git(&mut self, path: &Path) -> AppResult<()> {
        let Ok(meta) = std::fs::symlink_metadata(path) else { return Ok(()) };
        let parent = path.parent().unwrap_or(path);
        if meta.file_type().is_symlink() {
            let target = std::fs::read_link(path)?;
            let target = self.place(parent, &target.to_string_lossy())?;
            return if self.new_here(path)? { self.dot_git(&target) } else { Ok(()) };
        }
        if meta.is_dir() {
            return self.git_folder(path);
        }
        let text = read(path)?;
        match text.strip_prefix("gitdir:") {
            Some(to) => {
                let to = self.place(parent, to.trim())?;
                self.git_folder(&to)
            }
            None => Ok(()),
        }
    }

    fn git_folder(&mut self, folder: &Path) -> AppResult<()> {
        if !self.new_here(folder)? {
            return Ok(());
        }
        self.settings(&folder.join("config"))?;
        self.settings(&folder.join("config.worktree"))?;
        self.objects(&folder.join("objects"))?;
        // A worktree shares the rest with the main repository.
        let common = read(&folder.join("commondir"))?;
        if common.trim().is_empty() {
            return Ok(());
        }
        let common = self.place(folder, common.trim())?;
        self.git_folder(&common)
    }

    /// Objects can be borrowed from other repositories.
    fn objects(&mut self, folder: &Path) -> AppResult<()> {
        if !self.new_here(folder)? {
            return Ok(());
        }
        for line in read(&folder.join("info").join("alternates"))?.lines() {
            let line = plain(line);
            if !line.is_empty() && !line.starts_with('#') {
                let other = self.place(folder, &line)?;
                self.objects(&other)?;
            }
        }
        Ok(())
    }

    /// Any setting with a place on another computer counts, as many are read
    /// by just looking (`include.path`, `mailmap.file`, `blame.ignoreRevsFile`).
    /// Only addresses of remotes are not.
    fn settings(&mut self, file: &Path) -> AppResult<()> {
        if !self.new_here(file)? {
            return Ok(());
        }
        let folder = file.parent().unwrap_or(file);
        // A line can go on after a `\` at its end.
        let text = read(file)?.replace("\r\n", "\n").replace("\\\n", "");
        for line in text.lines() {
            let line = plain(line);
            for (at, _) in line.match_indices('=') {
                let key = line[..at].trim_end().rsplit(|c: char| !c.is_ascii_alphanumeric() && c != '-').next().unwrap_or_default().to_ascii_lowercase();
                if matches!(key.as_str(), "url" | "pushurl" | "insteadof" | "pushinsteadof") {
                    continue;
                }
                let value = line[at + 1..].trim();
                let value = value.strip_prefix(":(optional)").unwrap_or(value);
                // `reftable://path` names a place too.
                if let Some((_, rest)) = value.split_once("://") {
                    self.place(folder, rest)?;
                }
                let named = self.place(folder, value)?;
                if key == "path" {
                    // More settings, which can name places in turn.
                    let named = match value.strip_prefix("~/").zip(std::env::home_dir()) {
                        Some((rest, home)) => home.join(rest),
                        None => named,
                    };
                    self.settings(&named)?;
                }
            }
        }
        Ok(())
    }
}

/// Without quotes, and with `\\` as the one `\` it stands for.
fn plain(line: &str) -> String {
    line.trim().replace('"', "").replace("\\\\", "\\")
}

/// The text of a file, empty when there is none.
fn read(file: &Path) -> AppResult<String> {
    if !file.is_file() {
        return Ok(String::new());
    }
    Ok(String::from_utf8_lossy(&std::fs::read(file)?).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    // `.invalid` is no computer; the check ends before anything connects to it.
    const FAR: &str = "//far.invalid/share/x";

    fn repository(folder: &Path) {
        std::fs::create_dir_all(folder.join(".git/objects/info")).unwrap();
        std::fs::write(folder.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        std::fs::write(folder.join(".git/config"), "[core]\n\tbare = false\n").unwrap();
    }

    fn with_config(text: &str) -> AppResult<()> {
        let dir = tempfile::tempdir().unwrap();
        repository(dir.path());
        std::fs::write(dir.path().join(".git/config"), text).unwrap();
        std::fs::write(dir.path().join(".git/more.cfg"), format!("[mailmap]\n file = {FAR}\n")).unwrap();
        std::fs::create_dir_all(dir.path().join("sub/deep")).unwrap();
        check(&dir.path().join("sub/deep"))
    }

    #[test]
    fn finds_settings_that_lead_elsewhere() {
        for text in [
            format!("[include]\npath = {FAR}"),
            format!("[include] path={FAR}"),
            format!("[INCLUDE]\r\n\tPath = \"{FAR}\"\r\n"),
            format!("[includeIf \"gitdir:a=b\"]\npath = {FAR}"),
            "[include]\npath = \\\\\\\\far.invalid\\\\share\\\\x".into(),
            "[include]\npath = /\"/far.invalid\"/share".into(),
            "[include]\npath = /\\\n/far.invalid/share".into(),
            "[include]\npath = more.cfg".into(),
            format!("[core]\nworktree = {FAR}"),
            format!("[blame]\nignoreRevsFile = :(optional){FAR}"),
            format!("[extensions]\nrefStorage = reftable://{FAR}"),
        ] {
            assert!(with_config(&text).is_err(), "{text}");
        }
    }

    #[test]
    fn leaves_usual_settings_alone() {
        for text in [
            "",
            "[remote \"origin\"]\n\turl = https://github.com/owner/repo.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*",
            // Only fetching goes there.
            "[remote \"nas\"]\n\turl = //nas/git/repo.git",
            "[http]\n\tproxy = http://proxy.example:8080",
            "[include]\n\tpath = missing.cfg\n[core]\n\thooksPath = .husky/_",
            "[core]\n\tworktree = C:/projects/a",
            "[include]\n\tpath = config",
        ] {
            with_config(text).unwrap_or_else(|e| panic!("{text}: {e}"));
        }
    }

    #[test]
    fn finds_folders_that_lead_elsewhere() {
        let dir = tempfile::tempdir().unwrap();
        let make = |name: &str, file: &str, text: &str| {
            let folder = dir.path().join(name);
            repository(&folder);
            std::fs::write(folder.join(".git").join(file), text).unwrap();
            folder
        };
        assert!(check(&make("objects", "objects/info/alternates", &format!("# a\n{FAR}\n"))).is_err());
        assert!(check(&make("common", "commondir", FAR)).is_err());
        assert!(check(&make("plain", "objects/info/alternates", "../../../common/.git/objects\n")).is_ok());

        let file = |name: &str, to: &str| {
            let folder = dir.path().join(name);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join(".git"), format!("gitdir: {to}\n")).unwrap();
            folder
        };
        assert!(check(&file("far", FAR)).is_err());
        assert!(check(&file("near", "../plain/.git")).is_ok());
        // The repository it leads to is looked at too.
        assert!(check(&file("through", "../common/.git")).is_err());
        // Without files of its own.
        assert!(check(&dir.path().join("common/.git")).is_err());
    }

    #[test]
    fn a_repository_may_use_the_computer_it_is_on() {
        let look = Look { allowed: vec!["nas".into()], seen: HashSet::new() };
        assert!(look.place(Path::new("x"), r"\\NAS\git\main").is_ok());
        assert!(look.place(Path::new("x"), r"\\other\git").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn knows_remotes_on_other_computers() {
        let here = Path::new("C:\\projects");
        for url in ["//nas/git/a", r"\\nas\git\a", "file://nas/git/a", "file:////nas/git/a"] {
            assert!(is_elsewhere(here, url), "{url}");
        }
        for url in ["https://github.com/a/b", "git@github.com:a/b", "ssh://git@host/a", "C:/git/a", "../a", "file:///C:/git/a"] {
            assert!(!is_elsewhere(here, url), "{url}");
        }
        assert!(!is_elsewhere(Path::new(r"\\nas\work"), "//nas/git/a"));
    }
}

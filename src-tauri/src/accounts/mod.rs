//! Accounts on Git hosts (GitHub, GitLab, others).
//!
//! Sign-in goes through git's credential helper. With Git Credential
//! Manager (part of Git for Windows) that opens the host's browser sign-in
//! once and keeps the token, and refreshes it, in the operating system's
//! credential store. Pushes from the app and from a terminal then use the
//! same login. Tokens never leave this process: the webview only sees the
//! account name. The host's API is used for the profile and for creating
//! repositories.

use std::io::Write;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::git;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Github,
    Gitlab,
    Other,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub provider: Provider,
    pub host: String,
    pub username: String,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperInfo {
    /// Configured `credential.helper` values.
    pub helpers: Vec<String>,
    /// Git Credential Manager version, when installed.
    pub manager: Option<String>,
}

struct Credential {
    username: String,
    password: String,
}

fn work_dir() -> std::path::PathBuf {
    std::env::temp_dir()
}

/// Runs `git credential <action>` with the given attributes on stdin.
fn credential(action: &str, attributes: &[(&str, &str)]) -> AppResult<String> {
    let mut input = String::new();
    for (key, value) in attributes {
        if value.contains('\n') || value.contains('\0') {
            return Err(AppError::InvalidArgument(format!("invalid {key}")));
        }
        input.push_str(&format!("{key}={value}\n"));
    }
    input.push('\n');
    let mut child = git::git_command(&work_dir())
        .args(["credential", action])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| AppError::Command(format!("cannot run git: {e}")))?;
    child.stdin.take().expect("stdin is piped").write_all(input.as_bytes())?;
    let output = child.wait_with_output()?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.contains("terminal prompts disabled") || stderr.contains("could not read Username") {
        return Err(AppError::Command(
            "No credential manager could sign you in. Install Git Credential Manager (included in Git for Windows), or sign in with a personal access token.".into(),
        ));
    }
    Err(AppError::Command(if stderr.is_empty() { "sign-in was cancelled".into() } else { stderr }))
}

fn fill(host: &str, username: Option<&str>) -> AppResult<Credential> {
    let mut attributes = vec![("protocol", "https"), ("host", host)];
    if let Some(user) = username {
        attributes.push(("username", user));
    }
    let output = credential("fill", &attributes)?;
    let field = |key: &str| output.lines().find_map(|l| l.strip_prefix(&format!("{key}="))).map(str::to_string);
    match (field("username"), field("password")) {
        (Some(username), Some(password)) if !password.is_empty() => Ok(Credential { username, password }),
        _ => Err(AppError::Command("sign-in was cancelled".into())),
    }
}

pub fn helper_info() -> HelperInfo {
    let helpers = git::run(&work_dir(), &["config", "--get-all", "credential.helper"])
        .map(|out| out.lines().map(str::trim).filter(|l| !l.is_empty()).map(str::to_string).collect())
        .unwrap_or_default();
    let manager = git::run(&work_dir(), &["credential-manager", "--version"]).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    HelperInfo { helpers, manager }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .http_status_as_error(false)
        .user_agent("CreaCore")
        .build()
        .into()
}

fn api_base(provider: Provider, host: &str) -> Option<String> {
    match provider {
        Provider::Github if host == "github.com" => Some("https://api.github.com".into()),
        Provider::Github => Some(format!("https://{host}/api/v3")),
        Provider::Gitlab => Some(format!("https://{host}/api/v4")),
        Provider::Other => None,
    }
}

fn request(method: &str, url: &str, token: &str, body: Option<Value>) -> AppResult<(u16, Value)> {
    let agent = agent();
    let auth = format!("Bearer {token}");
    let mut response = match (method, body) {
        ("GET", _) => agent.get(url).header("Authorization", &auth).header("Accept", "application/json").call(),
        (_, Some(body)) => agent.post(url).header("Authorization", &auth).header("Accept", "application/json").send_json(body),
        (_, None) => agent.post(url).header("Authorization", &auth).send_empty(),
    }
    .map_err(|e| AppError::Command(format!("cannot reach {url}: {e}")))?;
    let status = response.status().as_u16();
    let value = response.body_mut().read_json::<Value>().unwrap_or(Value::Null);
    Ok((status, value))
}

fn api_message(value: &Value) -> String {
    value
        .get("message")
        .and_then(|m| m.as_str().map(str::to_string).or_else(|| Some(m.to_string())))
        .or_else(|| value.get("error_description").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_else(|| "unexpected response".into())
}

/// Profile of the signed-in user; falls back to the credential's user name.
fn profile(provider: Provider, host: &str, credential: &Credential) -> AppResult<Account> {
    let mut account = Account { provider, host: host.to_string(), username: credential.username.clone(), name: None, avatar_url: None };
    let Some(base) = api_base(provider, host) else { return Ok(account) };
    let (status, value) = request("GET", &format!("{base}/user"), &credential.password, None)?;
    match status {
        200 => {
            let login = value.get(if provider == Provider::Github { "login" } else { "username" }).and_then(Value::as_str);
            if let Some(login) = login {
                account.username = login.to_string();
            }
            account.name = value.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()).map(str::to_string);
            account.avatar_url = value.get("avatar_url").and_then(Value::as_str).map(str::to_string);
            Ok(account)
        }
        401 => Err(AppError::Command(format!("{host} rejected the stored login: {}", api_message(&value)))),
        // Tokens without profile scope (some GitLab logins) still push fine.
        _ => Ok(account),
    }
}

/// Signs in through the credential helper (a browser window with Git Credential Manager).
pub fn sign_in(provider: Provider, host: &str) -> AppResult<Account> {
    let credential = fill(host, None)?;
    let account = profile(provider, host, &credential)?;
    // Tell the helper the credential worked, so it is stored.
    let _ = credential_store(host, &credential.username, &credential.password);
    Ok(account)
}

/// Signs in with a personal access token: checks it, then stores it with the credential helper.
pub fn sign_in_with_token(provider: Provider, host: &str, username: &str, token: &str) -> AppResult<Account> {
    let user = if username.is_empty() { if provider == Provider::Gitlab { "oauth2" } else { "token" } } else { username };
    let credential = Credential { username: user.to_string(), password: token.to_string() };
    let account = profile(provider, host, &credential)?;
    credential_store(host, user, token)?;
    Ok(account)
}

fn credential_store(host: &str, username: &str, password: &str) -> AppResult<()> {
    credential("approve", &[("protocol", "https"), ("host", host), ("username", username), ("password", password)]).map(|_| ())
}

/// Removes the stored login from the credential helper.
pub fn sign_out(host: &str, username: &str) -> AppResult<()> {
    credential("reject", &[("protocol", "https"), ("host", host), ("username", username)]).map(|_| ())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishOptions {
    pub provider: Provider,
    pub host: String,
    pub username: String,
    pub name: String,
    #[serde(default)]
    pub private: bool,
    #[serde(default)]
    pub description: String,
    /// For `Other`: the remote URL to push to.
    pub url: Option<String>,
    pub branch: String,
}

fn valid_repo_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 100 && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) && !name.starts_with('.')
}

/// Creates the remote repository (GitHub), adds it as `origin` and pushes the branch.
/// GitLab creates the project on the first push. Returns the web URL.
pub fn publish(root: &Path, options: &PublishOptions) -> AppResult<String> {
    // Names that start with a dash would be read as options of git.
    if options.branch.is_empty() || options.branch.starts_with('-') || options.url.as_deref().is_some_and(|u| u.trim().starts_with('-')) {
        return Err(AppError::InvalidArgument("that branch or address cannot be used".into()));
    }
    if git::run(root, &["remote", "get-url", "origin"]).is_ok() {
        return Err(AppError::Command("this repository already has an \"origin\" remote".into()));
    }
    if git::run(root, &["rev-parse", "--verify", "HEAD"]).is_err() {
        return Err(AppError::Command("commit something first: there is nothing to publish yet".into()));
    }
    let (clone_url, web_url) = match options.provider {
        Provider::Github => {
            if !valid_repo_name(&options.name) {
                return Err(AppError::InvalidArgument("use letters, digits, '-', '_' and '.' for the name".into()));
            }
            let credential = fill(&options.host, Some(&options.username))?;
            let base = api_base(Provider::Github, &options.host).expect("github has an API");
            let body = serde_json::json!({ "name": options.name, "private": options.private, "description": options.description });
            let (status, value) = request("POST", &format!("{base}/user/repos"), &credential.password, Some(body))?;
            if status != 201 {
                let detail = value.get("errors").map(|e| format!(" ({e})")).unwrap_or_default();
                return Err(AppError::Command(format!("GitHub could not create the repository: {}{detail}", api_message(&value))));
            }
            let clone = value.get("clone_url").and_then(Value::as_str).unwrap_or_default().to_string();
            let web = value.get("html_url").and_then(Value::as_str).unwrap_or_default().to_string();
            (clone, web)
        }
        Provider::Gitlab => {
            if !valid_repo_name(&options.name) {
                return Err(AppError::InvalidArgument("use letters, digits, '-', '_' and '.' for the name".into()));
            }
            let path = format!("{}/{}", options.username, options.name);
            (format!("https://{}/{path}.git", options.host), format!("https://{}/{path}", options.host))
        }
        Provider::Other => {
            let url = options.url.clone().filter(|u| !u.trim().is_empty()).ok_or_else(|| AppError::InvalidArgument("remote URL required".into()))?;
            (url.trim().to_string(), url.trim().trim_end_matches(".git").to_string())
        }
    };
    git::run(root, &["remote", "add", "origin", &clone_url])?;
    let mut push: Vec<&str> = vec!["push", "--set-upstream"];
    // GitLab's push-to-create makes private projects unless asked otherwise.
    let visibility;
    if options.provider == Provider::Gitlab {
        visibility = format!("project.visibility={}", if options.private { "private" } else { "public" });
        push.extend(["-o", &visibility]);
    }
    push.extend(["origin", &options.branch]);
    if let Err(error) = git::run(root, &push) {
        // The repository on GitHub is there now, and could not be made again: only pushing is left to do.
        if options.provider == Provider::Github {
            return Err(AppError::Command(format!("{web_url} was made, but pushing to it failed. Push again to finish. {error}")));
        }
        // Leave the repository as it was, so publishing can be retried.
        let _ = git::run(root, &["remote", "remove", "origin"]);
        return Err(error);
    }
    Ok(web_url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_names() {
        assert!(valid_repo_name("creacore"));
        assert!(valid_repo_name("my-app_2.0"));
        assert!(!valid_repo_name("has space"));
        assert!(!valid_repo_name(".hidden"));
        assert!(!valid_repo_name(""));
    }

    #[test]
    fn api_bases() {
        assert_eq!(api_base(Provider::Github, "github.com").unwrap(), "https://api.github.com");
        assert_eq!(api_base(Provider::Gitlab, "gitlab.example.com").unwrap(), "https://gitlab.example.com/api/v4");
        assert!(api_base(Provider::Other, "x").is_none());
    }
}

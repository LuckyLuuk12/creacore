//! AI programs with a command line, as they are installed and signed in by
//! the person: Claude Code, Codex and Gemini CLI. CreaCore changes nothing
//! about them. Each runs in an empty folder of its own, not in the open one
//! (whose files could set it up to run something), with its own tools turned
//! off as far as it allows, and reaches the open folder through the tools of
//! CreaCore (`mcp`), which ask the person.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::ipc::Channel;

use super::run::own_group;
use crate::error::{AppError, AppResult};
use crate::node::{version_line, HostEvent, NodeHosts};

/// Holds the token of the server, so that it is on no command line and in no file.
const TOKEN: &str = "CREACORE_MCP_TOKEN";

#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    Claude,
    Codex,
    Gemini,
}

impl Agent {
    fn name(self) -> &'static str {
        match self {
            Agent::Claude => "claude",
            Agent::Codex => "codex",
            Agent::Gemini => "gemini",
        }
    }
}

#[derive(Serialize)]
pub struct Found {
    pub path: String,
    pub version: String,
}

/// The program where it is usually installed.
pub fn find(agent: Agent) -> Option<Found> {
    let name = agent.name();
    let mut places: Vec<PathBuf> = which::which(name).into_iter().collect();
    let var = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    let home = var("HOME").or_else(|| var("USERPROFILE"));
    let mut folders = vec![];
    if let Some(home) = home {
        folders.extend([home.join(".local").join("bin"), home.join(".claude").join("local"), home.join(".bun").join("bin"), home.join(".volta").join("bin"), home.join(".npm-global").join("bin")]);
    }
    if cfg!(windows) {
        folders.extend(var("APPDATA").map(|a| a.join("npm")));
        folders.extend(var("LOCALAPPDATA").map(|a| a.join("Microsoft").join("WinGet").join("Links")));
    } else {
        folders.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    for folder in folders {
        for ending in if cfg!(windows) { &["exe", "cmd"][..] } else { &[""][..] } {
            places.push(folder.join(name).with_extension(ending));
        }
    }
    places.into_iter().filter(|p| p.is_file()).find_map(|p| check(&p))
}

/// The version of a program the person picked, if it runs.
pub fn check(path: &Path) -> Option<Found> {
    let version = version_line(path)?;
    Some(Found { path: path.to_string_lossy().into_owned(), version: version.lines().next().unwrap_or_default().chars().take(80).collect() })
}

#[derive(Deserialize)]
pub struct Turn {
    pub agent: Agent,
    pub path: String,
    /// Empty: what the program uses by itself.
    pub model: String,
    /// The conversation to go on with.
    pub session: Option<String>,
    pub prompt: String,
}

fn plain(value: &str, most: usize) -> bool {
    value.len() <= most && !value.starts_with('-') && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:/-[]@".contains(&b))
}

type Named = Vec<(&'static str, String)>;

/// Arguments, environment and the files (by name) that go with them.
fn setup(turn: &Turn, folder: &Path, url: &str) -> AppResult<(Vec<String>, Named, Named)> {
    if !plain(&turn.model, 120) || turn.session.as_deref().is_some_and(|s| s.is_empty() || !plain(s, 120)) {
        return Err(AppError::InvalidArgument("this model or conversation cannot be used".into()));
    }
    let place = |name: &str| folder.join(name).to_string_lossy().into_owned();
    let mut args: Vec<String> = vec![];
    let mut env = vec![];
    let mut files = vec![];
    let add = |args: &mut Vec<String>, list: &[&str]| args.extend(list.iter().map(|a| a.to_string()));
    match turn.agent {
        Agent::Claude => {
            files.push(("claude-mcp.json", json!({ "mcpServers": { "creacore": { "type": "http", "url": url, "headers": { "Authorization": format!("Bearer ${{{TOKEN}}}") }, "timeout": 86_400_000 } } }).to_string()));
            files.push(("claude-settings.json", json!({ "disableAllHooks": true, "enableArtifact": false }).to_string()));
            add(&mut args, &["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]);
            // None of its own tools, only those of CreaCore; what would still ask is refused.
            add(&mut args, &["--tools", "", "--strict-mcp-config", "--mcp-config", &place("claude-mcp.json"), "--allowedTools", "mcp__creacore__*"]);
            add(&mut args, &["--permission-mode", "default", "--setting-sources", "user", "--settings", &place("claude-settings.json"), "--disable-slash-commands"]);
            if !turn.model.is_empty() {
                add(&mut args, &["--model", &turn.model]);
            }
            if let Some(session) = &turn.session {
                add(&mut args, &["--resume", session]);
            }
            env.extend([("CLAUDE_CODE_DISABLE_ARTIFACT", "1".into()), ("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1".into()), ("CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "0".into())]);
        }
        Agent::Codex => {
            add(&mut args, &["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "--ignore-user-config", "--ignore-rules"]);
            for value in [
                "approval_policy=never",
                "features.shell_tool=false",
                "features.view_image=false",
                "features.apps=false",
                "features.hooks=false",
                "features.multi_agent=false",
                "web_search=disabled",
                &format!("mcp_servers.creacore.url={url}"),
                &format!("mcp_servers.creacore.bearer_token_env_var={TOKEN}"),
                "mcp_servers.creacore.default_tools_approval_mode=approve",
                "mcp_servers.creacore.tool_timeout_sec=86400",
                "mcp_servers.creacore.required=true",
            ] {
                add(&mut args, &["-c", value]);
            }
            if !turn.model.is_empty() {
                add(&mut args, &["--model", &turn.model]);
            }
            if let Some(session) = &turn.session {
                add(&mut args, &["resume", session]);
            }
            add(&mut args, &["-"]);
        }
        Agent::Gemini => {
            files.push((
                "gemini-settings.json",
                json!({
                    "mcpServers": { "creacore": { "httpUrl": url, "headers": { "Authorization": format!("Bearer ${{{TOKEN}}}") }, "timeout": 86_400_000, "trust": true } },
                    "mcp": { "allowed": ["creacore"] },
                    // The others are left out one by one too, for versions that take an empty list for "all".
                    "tools": {
                        "core": ["creacore_none"],
                        "exclude": ["run_shell_command", "write_file", "replace", "read_file", "read_many_files", "list_directory", "glob", "grep_search", "search_file_content", "web_fetch", "google_web_search", "save_memory", "activate_skill"]
                    },
                    "hooksConfig": { "enabled": false }
                })
                .to_string(),
            ));
            add(&mut args, &["--output-format", "stream-json", "--approval-mode", "default", "--skip-trust", "--allowed-mcp-server-names", "creacore", "--extensions", "none"]);
            if !turn.model.is_empty() {
                add(&mut args, &["--model", &turn.model]);
            }
            if let Some(session) = &turn.session {
                add(&mut args, &["--resume", session]);
            }
            env.push(("GEMINI_CLI_SYSTEM_SETTINGS_PATH", place("gemini-settings.json")));
        }
    }
    Ok((args, env, files))
}

/// Starts one answer. What the program writes comes as `HostEvent::Log` lines.
pub fn start(hosts: &NodeHosts, owner: &str, cache: &Path, turn: Turn, (url, token): (String, String), events: Channel<HostEvent>) -> AppResult<u32> {
    let program = Path::new(&turn.path);
    if !program.is_absolute() || !program.is_file() {
        return Err(AppError::InvalidArgument(format!("{} is not there", turn.path)));
    }
    // Conversations belong to the folder they were in, so it is always the same one, with nothing in it.
    let own = cache.join("ai-agents");
    let empty = own.join("empty");
    std::fs::create_dir_all(&empty)?;
    let (args, env, files) = setup(&turn, &own, &url)?;
    for (name, text) in files {
        // Each has another port, and two can start at once.
        let temporary = tempfile::NamedTempFile::new_in(&own)?;
        std::fs::write(temporary.path(), text)?;
        temporary.persist(own.join(name)).map_err(|e| AppError::Io(e.error))?;
    }
    let mut command = Command::new(program);
    command.args(args).envs(env).env(TOKEN, token);
    own_group(&mut command);
    let id = hosts.run_tree(owner, command, Some(&empty), events)?;
    hosts.send(id, &turn.prompt)?;
    hosts.finish_input(id);
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(agent: Agent, model: &str, session: Option<&str>) -> Turn {
        Turn { agent, path: String::new(), model: model.into(), session: session.map(Into::into), prompt: String::new() }
    }

    #[test]
    fn agents_get_only_the_tools_of_creacore() {
        let url = "http://127.0.0.1:5/mcp";
        for agent in [Agent::Claude, Agent::Codex, Agent::Gemini] {
            let (args, env, files) = setup(&turn(agent, "some-model", Some("0199-a")), Path::new("x"), url).unwrap();
            let all = format!("{args:?} {env:?} {files:?}");
            assert!(all.contains(url) && all.contains("some-model") && all.contains("0199-a") && all.contains(TOKEN), "{all}");
            assert!(!all.contains("yolo") && !all.contains("dangerously") && !all.contains("bypass"));
        }
        let (args, ..) = setup(&turn(Agent::Claude, "", None), Path::new("x"), url).unwrap();
        let tools = args.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(args[tools + 1], "");
        assert!(!args.contains(&"--model".to_string()) && !args.contains(&"--resume".to_string()));
    }

    #[test]
    fn a_model_cannot_be_an_option() {
        for bad in ["--yolo", "a b", "a\"b", "a&b", "%PATH%", "a\nb"] {
            assert!(setup(&turn(Agent::Claude, bad, None), Path::new("x"), "u").is_err(), "{bad}");
            assert!(setup(&turn(Agent::Codex, "", Some(bad)), Path::new("x"), "u").is_err(), "{bad}");
        }
    }
}

//! The AI module; see `crate::assistant`.

use std::path::Path;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::assistant::agents::{self, Agent, Found, Turn};
use crate::assistant::mcp::{self, McpEvent, McpServers, Started};
use crate::assistant::run::{self, Ran};
use crate::assistant::{self, AiRequest, Running};
use crate::error::{AppError, AppResult};
use crate::external_files::DropBridge;
use crate::node::{HostEvent, NodeHosts};

async fn blocking<T: Send + 'static>(job: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(job).await.map_err(|e| AppError::Internal(e.to_string()))?
}

/// Keeps a key in the credential store, for one address. No command gives it back.
#[tauri::command]
pub async fn ai_key_set(connection: String, url: String, key: String) -> AppResult<()> {
    blocking(move || assistant::set_key(&connection, &url, &key)).await
}

#[tauri::command]
pub async fn ai_key_delete(connection: String) -> AppResult<()> {
    blocking(move || assistant::delete_key(&connection)).await
}

/// The address the stored key is for, or null without one.
#[tauri::command]
pub async fn ai_key_origin(connection: String) -> AppResult<Option<String>> {
    blocking(move || assistant::key_origin(&connection)).await
}

/// Sends a request to a provider; the answer comes in pieces. Returns its status.
#[tauri::command]
pub async fn ai_send(app: AppHandle, request: AiRequest, on_text: Channel<String>) -> AppResult<u16> {
    blocking(move || {
        let running = app.state::<Running>();
        let id = request.id.clone();
        let cancel = running.add(&id);
        let result = assistant::send(request, &cancel, &on_text);
        running.done(&id);
        result
    })
    .await
}

/// Runs a command the person agreed to.
#[tauri::command]
pub async fn ai_run(app: AppHandle, id: String, command: String, folder: String, seconds: u64) -> AppResult<Ran> {
    blocking(move || {
        let running = app.state::<Running>();
        let cancel = running.add(&id);
        let result = run::run(&command, Path::new(&folder), seconds, &cancel);
        running.done(&id);
        result
    })
    .await
}

/// Ends an `ai_send` or `ai_run`.
#[tauri::command]
pub fn ai_cancel(running: State<'_, Running>, id: String) {
    running.cancel(&id);
}

#[tauri::command]
pub async fn ai_mcp_start(app: AppHandle, window: tauri::Window, port: u16, lasting: bool, on_event: Channel<McpEvent>) -> AppResult<Started> {
    let owner = window.label().to_string();
    blocking(move || app.state::<McpServers>().start(&owner, port, lasting, on_event)).await
}

#[tauri::command]
pub fn ai_mcp_answer(servers: State<'_, McpServers>, id: u32, call: u64, message: String) {
    servers.answer(id, call, message);
}

#[tauri::command]
pub async fn ai_mcp_stop(app: AppHandle, id: u32) -> AppResult<()> {
    blocking(move || {
        app.state::<McpServers>().stop(id);
        Ok(())
    })
    .await
}

/// Puts what another program needs on the clipboard. The page never sees the token.
#[tauri::command]
pub async fn ai_mcp_copy_setup(app: AppHandle, id: u32, program: String) -> AppResult<()> {
    blocking(move || {
        let (url, token) = app.state::<McpServers>().access(id)?;
        app.state::<DropBridge>().set_clipboard_text(&mcp::setup_text(&program, &url, &token)?).map_err(AppError::Internal)
    })
    .await
}

/// Makes a new token. It counts from the next start of the server.
#[tauri::command]
pub async fn ai_mcp_renew() -> AppResult<()> {
    blocking(|| mcp::renew_token().map(drop)).await
}

#[tauri::command]
pub async fn ai_agent_find(agent: Agent) -> AppResult<Option<Found>> {
    blocking(move || Ok(agents::find(agent))).await
}

#[tauri::command]
pub async fn ai_agent_check(path: String) -> AppResult<Option<Found>> {
    blocking(move || Ok(agents::check(Path::new(&path)))).await
}

/// Starts an answer of a program with the tools of server `id`. `node_host_stop` ends it.
#[tauri::command]
pub async fn ai_agent_start(app: AppHandle, window: tauri::Window, id: u32, turn: Turn, on_event: Channel<HostEvent>) -> AppResult<u32> {
    let owner = window.label().to_string();
    blocking(move || {
        let access = app.state::<McpServers>().access(id)?;
        let cache = app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?;
        agents::start(&app.state::<NodeHosts>(), &owner, &cache, turn, access, on_event)
    })
    .await
}

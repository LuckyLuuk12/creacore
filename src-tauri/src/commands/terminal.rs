use tauri::ipc::Channel;
use tauri::Manager;

use crate::error::AppResult;
use crate::terminal::{TerminalEvent, TerminalInfo, TerminalManager};
use crate::util::blocking;

#[tauri::command]
pub async fn terminal_spawn(
    app: tauri::AppHandle,
    shell: Option<String>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<TerminalEvent>,
) -> AppResult<TerminalInfo> {
    let home = app.path().home_dir().ok();
    blocking(move || app.state::<TerminalManager>().spawn(shell, cwd, cols, rows, home, on_event)).await
}

#[tauri::command]
pub fn terminal_write(manager: tauri::State<'_, TerminalManager>, id: u32, data: String) -> AppResult<()> {
    manager.write(id, &data)
}

#[tauri::command]
pub fn terminal_resize(manager: tauri::State<'_, TerminalManager>, id: u32, cols: u16, rows: u16) -> AppResult<()> {
    manager.resize(id, cols, rows)
}

#[tauri::command]
pub async fn terminal_kill(app: tauri::AppHandle, id: u32) -> AppResult<()> {
    blocking(move || app.state::<TerminalManager>().kill(id)).await
}

#[tauri::command]
pub fn terminal_default_shell() -> String {
    crate::terminal::default_shell()
}

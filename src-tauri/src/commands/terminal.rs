use tauri::ipc::Channel;
use tauri::Manager;

use crate::error::AppResult;
use crate::terminal::{TerminalEvent, TerminalInfo, TerminalManager};

#[tauri::command]
pub fn terminal_spawn(
    app: tauri::AppHandle,
    manager: tauri::State<'_, TerminalManager>,
    shell: Option<String>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<TerminalEvent>,
) -> AppResult<TerminalInfo> {
    let home = app.path().home_dir().ok();
    manager.spawn(shell, cwd, cols, rows, home, on_event)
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
pub fn terminal_kill(manager: tauri::State<'_, TerminalManager>, id: u32) -> AppResult<()> {
    manager.kill(id)
}

#[tauri::command]
pub fn terminal_default_shell() -> String {
    crate::terminal::default_shell()
}

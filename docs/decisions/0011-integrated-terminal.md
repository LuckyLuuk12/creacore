# 0011: Integrated terminal on real pseudo terminals

**Context.** The bottom area should offer a terminal. It should be useful
without setup: when a file is open, the terminal should start in that
file's folder.

**Decision.**
- The Rust side uses `portable-pty` (ConPTY on Windows). `TerminalManager`
  owns the sessions. The commands are `terminal_spawn`, `terminal_write`,
  `terminal_resize`, `terminal_kill` and `terminal_default_shell`.
- Output streams to the webview through a `tauri::ipc::Channel` as `data`
  and `exit` events. The reader thread decodes UTF-8 across chunk
  boundaries. All sessions are killed when the app exits.
- The frontend renders with xterm.js (fit and web-links addons). Colors come
  from the theme tokens and update with the theme.
- The default shell is PowerShell 7 (`pwsh`), else Windows PowerShell, on
  Windows, and `$SHELL` elsewhere. The `terminal.shell` setting overrides it;
  a path with spaces can be put in quotes, with arguments after it.
- Working folder: a new terminal starts in the folder of the active file,
  else of any open file, else the home folder. A terminal that has not been
  typed into yet follows the active file (`terminal.followActiveFile`): it
  is restarted in the new folder when you switch files. "Open in Terminal"
  (editor tab menu, Command Palette) reuses an unused terminal or creates a
  new one.
- Text files are read and written by Rust commands (`file_read_text`,
  `file_write_text`) instead of the fs plugin, so no broad fs scope is
  granted to the webview.

**Consequences.**
- The browser preview cannot run processes; the panel says so.
- Restarting an unused terminal is cheap and invisible, but it means its
  scrollback is cleared when it follows a new file.

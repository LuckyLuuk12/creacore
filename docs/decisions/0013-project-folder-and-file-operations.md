# 0013: Project folders, file operations and the "Layout" name

**Context.** Users want to open a folder as their working context, as in
VS Code, and to rename, move and delete its files from inside the app. The
word "workspace" was already used for panel arrangements (Graphics,
General), which made "open a folder as workspace" confusing. Side panels
also lost their width when the window was resized.

**Decision.**
- `ProjectService` (`app.project`) holds the open folder and a list of
  recent folders in the `project` state document. The last folder is
  reopened at startup. It sets the context key `projectOpen` and emits
  `project:changed`. A recursive watcher in Rust
  (`notify-debouncer-full`) emits `project://changed` with the folders
  that changed, debounced. It runs without the debouncer's file-id cache,
  which walks every file under the root before watching (81 s for a large
  folder, against under a millisecond without it). It starts in the
  background, so opening a folder never waits for it, and there is one
  watcher per window.
- `FileOperationService` (`app.files`) creates, renames, moves, copies and
  deletes. It keeps open documents pointing at their files after a rename
  or move and tells the project which folders changed. Modules can take
  part in renames through rename participants, which may handle the rename
  themselves, let it continue or cancel it (used by the converter, ADR
  0016).
- Deleting moves files to the trash (`trash` crate) unless the user picks
  Delete Permanently. Rename refuses to overwrite an existing file, except
  when only the letter case changes.
- `FileDecorationRegistry` (`app.fileDecorations`) lets modules color and
  badge files in trees (used by git).
- Panel arrangements are called **layouts** in the interface from now on:
  the Layout menu, the layout selector and the Startup Layout setting. The
  code keeps the `workspace` names so stored state stays valid.
- Dockview runs with `proportionalLayout: false` and the editor group has
  high priority, so the editor area takes up window resizes and side
  panels keep the width the user gave them.

**Consequences.**
- The window title reads "document - folder - CreaCore". The terminal
  starts in the project folder when no file is open.
- The browser preview uses a small in-memory demo folder, so the explorer
  can be tried without the desktop app.

# Plan: Find in Files

Status: built ([ADR 0045](../decisions/0045-find-in-files.md)). Not applied on the web:
`.gitignore`. Folders on a paired device are not searched.

## Goal

Search the text of every file in the open folder, jump to a match, and
replace across files without fear of damaging anything.

## Design

**Native side (`src-tauri/src/project/search.rs`)**
- `search_start(root, query, options)` walks the folder with the same rules
  as `project::list_files`, on a background thread. Matches arrive in
  batches as events with the search's id; `search_cancel(id)` stops it.
- Options: match case, whole word, regular expression, include and exclude
  patterns (`globset` is already a dependency), respect `.gitignore`.
- The `regex` crate runs in linear time, so no pattern can hang the search.
- Skipped: binary files (a zero byte in the first 8 KB) and files over
  5 MB. The panel says how many were skipped.
- Limits: 10,000 matches in total, and long lines cut to the part around
  the match. The panel says when a limit was reached.

**Web version**
- A worker does the same over `web-fs`. It uses JavaScript expressions,
  which can hang, so a file that takes over 2 seconds stops the worker and
  is reported.
- Folders on a paired device are not searched in the first version: every
  file would travel over the network.

**Module (`src/lib/modules/search/`)**
- Panel "Search" in the left side bar, Ctrl+Shift+F. The selected text
  becomes the query.
- Results grouped by file with the match highlighted. Click opens the file
  at the match; double-click keeps the tab.
- Files with unsaved changes are searched as they are in the editor, not as
  they are on disk.
- F4 and Shift+F4 go to the next and previous result.
- A search in a folder is also in the Explorer's right-click menu.

**Replace**
- Shows old and new text for each match before anything is written. Single
  matches and whole files can be left out.
- Files open in an editor change there, as one undo step, and stay unsaved.
  Others are written to disk.
- Just before writing, each file is compared with what was searched. A file
  that changed since is skipped and listed.
- "Undo Replace" puts back the files written to disk, as long as they were
  not changed again.
- File encoding and line endings stay as they were.

## Tests

- Rust: options, patterns, binary files, limits, cancelling.
- The same set of cases for the web worker, so both give equal results.
- Replace: CRLF files, a file changed in between, undo.

## Open questions

- Search inside PDF text and notes' properties? Proposed: later, as sources
  that other modules add.

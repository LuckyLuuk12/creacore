# 0028: Files dropped or pasted from the file manager

(0027 is reserved for WakaTime, see docs/plans/wakatime.md.)

**Context.** Files dragged from the desktop or the file manager should open
where they are, without being copied into the project. Dropped onto an
explorer folder they should be copied there. One image dropped onto an
open image should compare the two. Ctrl+V after copying files in the file
manager should do the same, depending on what has focus.

**Decision.**
- What a drop or paste does (`planReceive` in `src/lib/app/external-files.ts`):
  - onto an explorer folder (or with the explorer focused, for paste): the
    files are copied into that folder, never overwriting ("name copy");
  - one image onto an editor group showing an image (or pasted with that
    editor focused): an image comparison of the two opens;
  - a single folder on its own: it opens as the project;
  - anything else: each file opens in its editor, in the group it was
    dropped on. Folders among other files are skipped with a message.
- While dragging, an outline with a label ("Open", "Open 3 files",
  "Compare with logo.png") marks where the drop goes; explorer folders
  highlight as they do for moves.
- The module `externalFiles` ("Dropped and Pasted Files") listens for
  drops and pastes on the window; the explorer handles drops onto its
  folders itself.

**Getting real paths.** Native window drag and drop stays off
(`dragDropEnabled: false`): turning it on takes HTML5 drag and
drop away from the webview, which tabs, panels and the explorer use (ADR 0009). A
drop therefore arrives as a DOM event with `File` objects and no paths:
- Windows: the page posts the files with WebView2's
  `chrome.webview.postMessageWithAdditionalObjects`; a message handler
  added to each webview (`src-tauri/src/external_files.rs`, through
  `drop_bridge_enable`) reads their paths and sends them back as the
  `creacore://dropped-paths` event. Messages of Tauri's own IPC are
  strings and are left alone.
- Elsewhere: `text/uri-list` where the webview offers it (Linux).
- Otherwise (macOS, the browser preview): only the contents are known.
  Copying into a folder writes them there; opening writes them to a fresh
  folder in the app's cache first (`fs_import_bytes`), so edits do not
  reach the original. Dropped folders cannot be read this way.

**Clipboard.** Files on the system clipboard are read and written natively
with `arboard` (`clipboard_file_paths`, `clipboard_set_file_paths`).
- Explorer Copy also puts the files on the system clipboard, so the file
  manager can paste them. Explorer Cut writes the paths as text instead,
  so a later paste moves the cut files rather than older copied ones.
- Explorer Paste copies files copied in the file manager since the
  explorer's own Cut or Copy; otherwise it pastes those as before.
- Elsewhere, Ctrl+V outside text inputs opens or compares as above. In the
  image editor, copied pixels (a screenshot) still paste into the image;
  only a copied image file compares.

**Consequences.**
- On macOS a dropped file opens as a copy until a native path source is
  added (for example a drop handler that keeps HTML5 drag and drop).
- Two new Windows-only dependencies (`webview2-com`, `windows-core`) must
  stay on the versions wry uses, or the WebView2 types do not match.

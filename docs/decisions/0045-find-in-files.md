# 0045: Find in Files

**Context.** Only file names could be searched. Replacing across files can
damage a lot at once, so it has to be possible to check it and take it back.

**Decision.**
- The app searches natively (`src-tauri/src/project/search.rs`) on worker
  threads, by the folder's `.gitignore`, with the `regex` crate: it runs in
  linear time, so no pattern can hang the search. Results stream in batches.
- The web version does the same in a worker (`modules/search/worker.ts`)
  with JavaScript expressions. Those can hang, so a file that takes too long
  stops the worker and is reported. `.gitignore` is not applied there.
- Files over 5 MB and binary files are skipped and counted. Columns are
  UTF-16 units on both sides.
- Files with unsaved changes are searched as they are in the editor.
- Replacing shows old and new text first. Open files change in their editor
  as one undo step; others are written, and "Undo Replace" puts those back.

**Consequences.** Folders on a paired device are not searched: every file
would travel over the network.

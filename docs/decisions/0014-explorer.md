# 0014: Explorer with compact paths and grouped files

**Context.** The folder tree should feel like VS Code's explorer, with
extra options that can be turned off: chains of single folders shown as one
path, a lone file folded into that path, and files that share a name
(`index.css`, `index.html`, `index.js`) grouped into one collapsible entry.

**Decision.**
- The explorer is its own module (`modules/explorer`). Turning it off in
  the Plugins editor removes the panel and its commands.
- The rows are computed by a pure function, `buildRows` in `tree.ts`, from
  the loaded folder listings, the expanded set and the options. It is unit
  tested without the DOM. Rust annotates each folder listing with
  `empty` and `onlyChild` so compact chains need no extra round trips.
- Options are settings in the Explorer category: compact folders, compact
  single files, file grouping (off, by extension, by prefix before the
  first dot), indentation, indent guides, sort order, sort by, hidden
  files, exclude globs, confirm delete, reveal active file and single-click
  open.
- The tree is virtualized at a fixed row height. Expanded folders are
  stored per project folder in the `explorer` state document.
- Renaming a group renames every file in it. Editing keys (F2, Delete,
  Ctrl+C and so on) only apply while the tree has focus (`explorerFocus`).
  The context menu is the `explorer/context` menu, so other modules add
  entries to it (the converter adds "Convert To…").

**Consequences.**
- A compact row is one row: selecting it selects the deepest folder or the
  file at the end of the chain.
- Grouping is per folder only; files in different folders never group.

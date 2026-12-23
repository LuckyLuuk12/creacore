# 0005: State persistence

**Context.** Settings, workspace layouts and the session must survive
restarts and crashes. They must also survive app upgrades and downgrades.

**Decision.**
- Each concern is a separate **versioned JSON document**: `{version, data}`
  with a migration chain (`core/persistence/persisted-document.ts`).
  - A corrupt document is backed up to `<key>.corrupt` and replaced by
    defaults.
  - A document from a newer app version is loaded read-only and never
    overwritten.
  - A document that cannot be read (locked by another program) is tried
    three times, then used read-only, so defaults never replace it.
  - Writes are debounced and flushed on shutdown. Only a document that was
    changed here is written: another window may have written a newer one.
- **In Tauri**, the Rust `StateStore` writes atomically into
  `<config dir>/state/` (temp file, fsync, rename). Keys are validated and
  documents are capped at 8 MB. Work runs on the blocking pool.
- **In the browser** (`bun run dev`), `localStorage` is used.
- **Hot exit:** editor types can provide `session.save`/`restore`, so
  unsaved scratch content comes back after a restart. On close, the user is
  asked to confirm only when a dirty document cannot be restored
  (`session.losesChanges`), and can save everything and quit from there.

**Consequences.** Project documents, such as graphics files from Phase 5
on, are *not* stored this way. They get real file I/O through dedicated
Rust commands. The state store is only for application state.

# 0002: Docking with dockview-core

**Context.** The spec asks for Dockview with dockable, persistable panels.
Dockview ships adapters for React, Vue and Angular. Its Svelte support is
community-maintained and targets Svelte 4. I found no maintained Svelte 5
adapter.

**Decision.**
- Use the framework-agnostic **`dockview-core` 8.x** directly.
  - A small in-repo adapter (`workspace/dockview/svelte-renderer.svelte.ts`)
    mounts Svelte 5 components with `mount`/`unmount` and reactive `$state`
    props. Components are lazy-loaded.
  - Dockview's CSS is vendored, with its license, and themed by mapping
    `--dv-*` variables to our `--cc-*` tokens.
- Use **two nested docks**: a workbench dock for tool panels around one
  editor-area panel, and an editor dock inside it for documents.
  - Workspace switches reload only the outer layout.
  - The editor dock's DOM host is re-parented, so open documents stay mounted.
- Dockview cannot veto a close, so a custom tab component sends close
  requests through the dirty-document check.

**Consequences.**
- We maintain about 150 lines of adapter code; it depends only on Dockview's
  stable renderer interfaces.
- Documents and tool panels cannot be mixed in one group. This is intended:
  it is the same model as VS Code's editor area.
- Popout windows (Dockview's `addPopoutGroup`) are not used yet. They would
  need Tauri multi-window support and are deferred.

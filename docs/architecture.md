# CreaCore architecture

This document describes the application foundation as implemented. The
product specification is [app_design.md](app_design.md). The reasons behind
individual choices are in [decisions/](decisions/).

## Layers

```
src-tauri/            Rust backend: window, logging, atomic state storage
src/lib/core/         Framework-free services (plain TypeScript, unit tested)
src/lib/workspace/    Docking, panels, editors, documents, workspaces
src/lib/app/          Application composition, module host, session, native bridge
src/lib/modules/      Feature modules (workbench, scratch, graphics placeholder)
src/lib/shell/        Svelte UI for the chrome: menubar, toolbar, palette, status bar
src/routes/           SvelteKit entry (static SPA, SSR off)
```

Dependencies point downward only: `modules` and `shell` → `app` → `workspace`
→ `core`. `core` imports neither Svelte components nor Dockview, so it can be
tested in Node (`bun run test`).

## Application and services

`Application` (`src/lib/app/application.svelte.ts`) constructs every service
and starts them in a fixed order:

1. Global error handlers, then the native log sink.
2. Context keys and input-focus tracking.
3. Settings are loaded.
4. Modules are added and their `register()` hooks run.
5. Workbench layout and session state are loaded.
6. Keybindings are attached and startup modules are activated.
7. The close-request guard is installed and `ready` is set.

Services are also published in a `ServiceRegistry` with typed ids
(`app/services.ts`). The registry supports lazy factories and detects cycles.
Modules reach services through `ModuleContext.app`.

| Service | Responsibility |
|---|---|
| `CommandRegistry` | Every user action is a command with id, title, category, `when`/`enablement` expressions and an optional default keybinding. Handlers can be bound later, which enables lazy activation. |
| `KeybindingService` | Resolves key events to commands. It merges default bindings with user overrides (a `-command` entry removes a default) and evaluates `when`. |
| `ContextKeyService` | Holds the key/value context (`inputFocus`, `workspace`, `activeEditorType`, `panelOpen.<id>`, …) used by when-expressions in commands, menus and keybindings. |
| `EventBus` | Typed application events. Modules extend the `AppEvents` interface through declaration merging. |
| `SettingsService` | Typed setting definitions with user and workspace scopes. Values are validated, the store is versioned, and there is a `watch()` API. |
| `NotificationService` | Toasts, a notification history, and cancellable progress tasks (`withProgress`). |
| `DialogService`, `QuickInputService` | Queued confirm/prompt dialogs and the command palette / quick pick. |
| `MenuRegistry`, `ToolbarRegistry`, `StatusBarRegistry` | Contribution points rendered by the shell. |
| `CustomizationService` | The user's arrangement of the menubar, toolbar and status bar: item order, which zone each item is in, and hidden items (ADR 0009). |
| `ThemeService` | Built-in Dark and Light themes, a persisted library of user themes, and live token editing. Themes are applied as `data-theme` plus token overrides. |
| `LogService` | Structured logs written to the Output panel and, in Tauri, to the native log file. |
| `ProjectService` | The open project folder, recent folders and a file watcher (ADR 0013). |
| `FileOperationService` | Create, rename, move, copy and delete, keeping open documents in step; rename participants (ADR 0013). |
| `FileDecorationRegistry` | Colors and badges for files in trees, provided by modules such as git. |

### Reactivity bridge

The core services are plain TypeScript. Svelte components observe them
through `ChangeTracker`, which wraps `createSubscriber` from
`svelte/reactivity`. A service calls `track()` in its getters and `notify()`
when its state changes. This keeps the core independent of Svelte while UI
reads stay fine-grained.

### Disposables

Every registration returns a `Disposable`. Modules put them in
`ctx.subscriptions` (a `DisposableStore`), so deactivating a module removes
its commands, panels, menus and listeners.

## Modules

A `ModuleDefinition` has two phases:

- `register(ctx)` is cheap and declarative. It declares commands (with or
  without handlers), settings, menus, panels, editor types and workspaces.
  It runs for every module at startup.
- `activate(ctx)` does the real work. It runs at startup when
  `activation: 'startup'`. Otherwise it runs lazily, the first time one of
  these happens:
  - one of the module's commands is executed;
  - one of its panels or editors is displayed;
  - an activation event fires, such as `onWorkspace:graphics`.

A module that is off by default has its description in `about.ts` and the two
phases in `index.ts`, which loads only when the module is on (ADR 0061).

`ModuleHost` orders modules topologically by `dependencies` and tracks each
module's state: registered → initialized → active → deactivated, or failed,
or disabled.

Every feature is its own module, grouped by `category` in the Plugins
editor: workbench (required), open editors, output, notification center,
terminal, explorer (ADR 0014), source control (ADR 0015), accounts
(ADR 0019), file converter (ADR 0016), theme editor, welcome page, the
code and text editor (ADR 0018), scratch buffers and graphics with the
image editor (ADR 0017). Editor types declare the files they open; the
editor resolver (`app/editor-resolver.ts`) picks one per file. `disable(id)` disposes a module's contributions and its
dependents, live; `enable(id)` registers it again. Disabled ids are stored
in the `modules` state document. The application closes the panels and
editors of a module that is turned off (ADR 0010).
A module that fails to activate is reported and isolated; it does not crash
the app. This mechanism is what the video editor, audio editor and other
future editors will build on. A public plugin API would wrap the same
contract with a narrower, versioned context (see ADR 0006).

## Docking: two Dockview instances

The workbench uses two nested Dockview instances (`src/lib/workspace`):

- **Workbench dock**: holds the tool panels (left, right and bottom) around a
  single central panel, `workbench.editorArea`. That panel's group is locked
  and has no header.
- **Editor dock**: lives inside the editor area and holds document tabs and
  splits.

The editor dock's DOM host is re-parented whenever the workbench dock loads a
new layout. Switching workspaces therefore rearranges the tools without
closing or re-mounting open documents. This mirrors how VS Code and Blender
separate "workspace" from "open documents".

Dockview has no Svelte 5 adapter, so `dockview/svelte-renderer.svelte.ts`
implements `IContentRenderer` and `ITabRenderer` with Svelte's
`mount`/`unmount` and `$state` props. Components are loaded lazily through
dynamic import. Dockview has no close veto, so the custom `EditorTab` sends
close requests through `EditorAreaService.closeView`, which asks before
discarding dirty documents.

### Documents and views

`DocumentService` owns documents: their model, title, dirty flag and
`save()`. Editor views in the dock are only views of a document. Several
views can show the same document (split or duplicate), and the document is
closed when its last view closes. Editor types are registered in the
`EditorRegistry`. A type can supply `session.save`/`restore` so that
unsaved state survives a restart (hot exit).

Saves of one document run one after the other, and an edit made during a
save stays unsaved. A document remembers the state its file had (`stamp`):
a file that something else changed is read again when the document has no
unsaved changes, and saving over it asks first when it has.

### Workspaces and layouts

In the interface these are called **layouts**; "workspace" remains the
name in code and stored state (ADR 0013). Dockview runs with
`proportionalLayout: false` and a high-priority editor group, so side
panels keep their size when the window is resized.

A workspace is declared with a *layout spec* (`layout/layout-spec.ts`):
panel groups per side and their sizes. It is not a raw Dockview JSON, which
keeps module declarations stable across Dockview versions. The user's
arrangement of each workspace is stored as Dockview JSON in the `workspaces`
state document. **Reset layout** rebuilds it from the spec. **Save layout
as workspace** creates a custom workspace. Panels from modules that are
missing are filtered out on load.

Tool-panel groups can collapse to their tab strip
(`group-collapse.svelte.ts`). Stacked groups collapse vertically, and
side-by-side groups collapse sideways into a vertical tab strip. The
collapsed state is saved per workspace along with the layout.

A workspace can name the editor types it is made for (`editorTypes`). With
`workbench.layoutFollowsEditor` the workbench module's layout follower
switches to it while such an editor is active and back to the user's last
layout afterwards (ADR 0020).

## Persistence

State lives in versioned JSON documents (`PersistedDocument<T>`):

| Key | Contents |
|---|---|
| `settings` | User and per-workspace setting values |
| `workspaces` | Active workspace, per-workspace layouts, custom workspaces, default panels already offered |
| `session` | Open editors and their restorable state |
| `customization` | Order, zone and visibility of bar items |
| `themes` | User themes (base scheme plus token overrides) |
| `paint` | Image editor tool settings and colour lists (ADR 0023) |

Undo histories are separate binary blobs, one per file and editor kind,
kept by `UndoHistoryStore` (`app.histories`) in `<state dir>/history`
(IndexedDB in the browser). They expire after 30 days (ADR 0023).

The window's size and position are stored separately by the Tauri
window-state plugin (ADR 0008).

Secondary windows (ADR 0020) wrap the storage in `WindowScopedStorage`:
`workspaces`, `project` and `explorer` are read but kept in memory, and
`session` starts empty, so they never overwrite the main window's state.

Each document is stored as `{version, data}` and has migrations. When a
document can't be parsed, it is backed up to `<key>.corrupt` and defaults are
used. When a document was written by a newer version of the app, it is loaded
read-only so it is never overwritten. Writes are debounced and flushed on
shutdown.

There are three storage backends:

- Tauri: the Rust `StateStore` writes atomically (temp file, fsync, rename)
  into `<app config dir>/state`, with validated keys and a size cap.
- Browser: `localStorage`, used by `bun run dev`.
- Memory: used by tests.

## Keybindings

Bindings are normalized to forms such as `ctrl+shift+p`. `mod` means Cmd on
macOS and Ctrl elsewhere. Keys are matched on the physical `event.code`, so
layouts behave consistently. While an input has focus, plain typing keys are
not intercepted. User overrides are stored in the `workbench.keybindings`
setting and edited in the Keyboard Shortcuts editor. A shortcut can have two
steps, such as `ctrl+k ctrl+s`; the second key has three seconds to follow.

## Shell

The shell (`src/lib/shell`) is a column: title bar, optional horizontal
toolbar, the body, the status bar.

- **Title bar.** With `window.titleBar: custom` (the default) the window
  has no OS decorations and `TitleBar.svelte` holds the menu bar, the
  active document, the workspace and the window controls. Empty space is
  a drag region. `native` brings the OS frame back (ADR 0012).
- **Toolbar.** `workbench.toolbar.position` puts it on the left (default,
  vertical like an activity bar), on the right, or at the top. Its items
  can show a pressed state through a `toggled` when-expression;
  `panelShown.<id>` is true while a panel is the front tab of an expanded
  group. Toggling a shown panel collapses its group. Items without use in
  the open folder are left out through `needs`, and people can put spaces
  between them (ADR 0055).
- **Bottom area.** Terminal, Output and Notifications share a group that
  starts collapsed. Ctrl+J or a toolbar button expands it, and opening any
  of its panels expands it too.

### Shared controls

Use these from `components/ui` in place of the browser's own controls, which
look and act differently on each system:

- `Select` for `<select>`. With `onchange` the caller holds the value,
  without it bind `value`. `choices()` in `options.ts` makes options.
- `DatePicker` and `TimeField` for date and time fields. Nothing changes
  until the typed text is a whole date (`core/dates`).
- `{@attach keepScroll}` on a scrolling list that draws only the rows in
  view: browsers put it back at the top, without an event, when its panel
  was away.

## Native layer (Rust)

`src-tauri/src` exposes a few commands:

- `app_info`;
- `state_read`, `state_write`, `state_delete`;
- `file_read_text`, `file_write_text`, `known_paths`;
- `terminal_spawn`, `terminal_write`, `terminal_resize`, `terminal_kill`,
  `terminal_default_shell` (pseudo terminals via `portable-pty`, output
  streamed through an IPC channel; see ADR 0011);
- `fs_list_dir`, `fs_stat`, `fs_create`, `fs_rename`, `fs_copy`,
  `fs_delete`, `project_watch`, `project_unwatch` (project folders; ADR 0013);
- `git_info`, `git_repositories`, `git_status`, `git_stage`, `git_unstage`, `git_discard`,
  `git_commit`, `git_branches`, `git_diff`, `git_log`, `git_remote` (the git
  command line; ADR 0015);
- `convert_catalog`, `convert_targets`, `convert_file` (ADR 0016);
- `convert_tools`, `convert_tool_download`, `convert_tool_stop`,
  `convert_tool_remove` (converter tools that are not in the installer; ADR 0069);
- `fs_list_files` (Quick Open), `image_read`, `image_write` (ADR 0017);
- `window_open` (secondary windows; ADR 0020);
- `history_read`, `history_write`, `history_delete`, `history_prune` (undo
  histories; ADR 0023);
- `file_read_bytes`, `open_in_default_app`, `office_preview` (ADR 0022);
  listings and reads resolve paths inside archives (ADR 0021; other kinds
  than zip are read only, ADR 0059);
- `account_helper`, `account_sign_in`, `account_sign_in_token`,
  `account_sign_out`, `git_publish`, `git_remotes` (ADR 0019);
- `search_start`, `search_cancel` (Find in Files; ADR 0045);
- `folder_usage`, `folder_duplicates`, `file_write_part`, `http_send`
  (File Tools, Recorder, API Client; ADR 0049);
- `git_file_log`, `git_commit_diff`, `git_show`, `git_blame` (history of one file);
- `video_speech_samples`, `video_preview_copy` (ADR 0048);
- `net_*` for the Devices panel and `clipboard_set_text` (ADR 0043). Other
  devices never reach these: they can only make the requests listed there;
- `file_read_part`, `file_patch` (parts of large files; ADR 0059);
- `kernel_find`, `kernel_start` (running notebooks; ADR 0058);
- `updater_configured`, `updater_available`;
- `open_devtools`.

Errors are serialized as `{kind, message}`. Logging uses `tauri-plugin-log`
(stdout, a log file, and forwarding to the webview). Window permissions are
listed explicitly in `capabilities/default.json`. Heavy work, such as future
media processing, belongs in Rust commands that run off the main thread
(`spawn_blocking` or async), with progress reported through
`NotificationService.withProgress`.

## Extending

- **New editor (e.g. video):** add a module under `src/lib/modules/video`.
  Register an editor type, its panels and a `video` workspace, give it an
  `onWorkspace:video` activation event, and add it to `app/modules.ts`.
  Give the editor type `files: { extensions, open }` so files of its type
  open in it. When its files are text, build on the text document
  (`text-files/edits.ts`, `SplitEditor.svelte`; ADR 0059). Give it no
  toolbar button; when only few people need it, turn it off by default with
  `suggestFor` (ADR 0055) and give it an `about.ts` (ADR 0061).
- **New command:** call `commands.register({...})` in a module's
  `register()`. Add a `MenuItem` to show it in a menu. It appears in the
  palette automatically.
- **New feature:** make it a module of its own, so it can be turned off
  in the Plugins editor. Keep every registration and listener in
  `ctx.subscriptions`.
- **New toolbar button:** call `app.toolbar.register({ id, label, zone, order, command })`.
  Add `toggled: 'panelShown.<panel id>'` for a panel toggle.
  Users can then move or hide it. Status bar items need a `name` for the
  same menus.
- **New design token:** add a `--cc-*` variable to `styles/tokens.css`.
  The Theme Editor picks it up automatically.
- **New setting:** add the key to the `SettingValues` interface, then call
  `settings.register()`. It appears in the Settings editor automatically.

# 0033: VS Code extensions from Open VSX

**Context.** Users want the large catalog of VS Code extensions (themes,
small text tools, language helpers) in CreaCore, installed from a
marketplace panel as in VS Code. Implementing all of VS Code's extension
API at once is not realistic, so support has to grow step by step, and
an extension that uses something missing must not break the app.

**Decision.**
- A `vscode-extensions` module, the first opt-in module
  (`enabledByDefault: false`): it stays off until turned on in Plugins.
  The module host now stores both the modules turned off and the opt-in
  modules turned on.
- Extensions come from **Open VSX** (open-vsx.org), not the Visual Studio
  Marketplace, whose terms allow its use only from Microsoft's products.
  In the desktop app the native side (`extensions.rs`) searches, reads
  details and READMEs, downloads and unpacks `.vsix` packages into the
  app data folder (`extensions/<publisher.name>`), only from Open VSX
  addresses, with path and size checks. A `.vsix` file can also be
  installed. The browser preview talks to Open VSX directly and keeps
  installs in memory.
- An **Extensions** panel (left toolbar) lists installed extensions and
  searches Open VSX (sort by relevance, downloads, rating or date). An
  editor tab shows an extension's details and rendered README. Each
  extension gets a compatibility verdict from its manifest (`manifest.ts`):
  works, partly, needs Node.js, or unsupported, with the parts listed.
- **Declarative parts** become CreaCore contributions: color themes
  (`themes.ts` maps workbench colors to the design tokens and TextMate
  scopes to the syntax tokens, following `include`), commands in the
  palette and in the menus and buttons their conditions ask for,
  keyboard shortcuts (also of two keys), snippets, views, and setting defaults
  (values live in the `vscode.settings` setting, by full key, as in VS
  Code's settings.json). `package.nls.json` translations are applied.
- **Code** runs in one of two extension hosts that share one
  implementation of the `vscode` API (`host/api.ts`, with the API's
  classes and enums in `host/types.ts`):
  - **Node.js host** (desktop app): an extension's `main` build runs in a
    Node.js process (`host/node-host.ts`, bundled into
    `src-tauri/resources/vscode-node-host.cjs` by `bun run
    build:node-host` and embedded in the app). It uses Node's own
    `require`, so bundled language clients and the language servers they
    start work as in VS Code. Messages are JSON lines on stdin and stdout
    (prefixed, so stray output becomes log lines); child processes get no
    console window on Windows. One host per window, stopped with it.
  - **Web host**: an extension's `browser` build in a Web Worker
    (`host/worker.ts`), its files read ahead and run as CommonJS modules.
    Used in the browser preview and for extensions without a `main`.
  Everything posted between app and host is plain data (a Svelte state
  proxy cannot be cloned).
- **Node.js** (`node.rs`): CreaCore looks for installations on PATH, in
  Program Files, nvm, nvm-windows, Volta, fnm, Scoop, Homebrew, asdf and
  mise, and its own data folder, and runs `node --version` on each. The
  setting `vscode.nodePath` picks one; empty means the newest one at
  version 18 or later. When none is found, installing or starting a
  Node.js extension asks the user to choose one, download the current
  LTS release (from nodejs.org, checked against its SHA-256 sums,
  unpacked into `node/<version>` in the app data folder) or browse for a
  node executable. The command "Extensions: Choose Node.js…" asks again.
  The picker states that such extensions get full access to the user's
  files.
- **Mirrored editor state**: open text documents are sent to the hosts
  and kept in sync with incremental changes (sent shortly after typing,
  and always before a request, so answers fit the text), as are the
  active editor and its selections, saves, closes, folder changes and
  settings. VS Code language ids come from the file (`languages.ts`) and
  the languages extensions contribute.
- **Language features**: the code editor has a provider registry
  (`text-files/code/intelligence.svelte.ts`) any module can feed; the
  extension service registers one per host. Go to Definition (F12 and
  Ctrl+click) asks providers first and falls back to the editor's own
  heuristics. Added: Find All References (Shift+F12), Go to
  Implementations (Ctrl+F12), Type Definition, Declaration, Go to Symbol
  in Workspace (Ctrl+T), Rename Symbol (F2, also in files that are not
  open), Format Document (Shift+Alt+F), hover tooltips, completion (with
  snippets and extra edits such as imports), signature help, and Go to
  Symbol from providers. Diagnostics show as underlines, in a Problems
  list (Ctrl+Shift+M) and a status bar count. Editor decorations
  (`createTextEditorDecorationType`) are drawn, so indentation and
  highlight extensions work.
- **Conditions** (`when`): `core/context/when.ts` understands VS Code's
  whole syntax. `host/when-bridge.ts` answers its key names and the keys
  extensions set themselves, and gives each condition an app key of its
  own (`vscode.when.N`), so menus, buttons and shortcuts need nothing
  special.
- **What extensions show** (`host/ui.ts` in the host, `host/views.svelte.ts`
  in the app): tree views and webview views are panels, webviews are tabs,
  and quick picks and input boxes they build themselves use the app's own.
  A webview is a sandboxed frame without an origin, served through the
  `preview` scheme (`preview.rs`) from its extension's folder, with a small
  script in front that offers `acquireVsCodeApi()` and the theme's colors.
  Webviews are not reopened after a restart. Terminals are only for the
  Node.js host: they would let a web extension out of its sandbox.
- **Command links** run only in text its extension marked as trusted: the
  host rewrites those to a link scheme that is new in every session, and
  the app follows no other.
- Quick fixes and refactorings (Ctrl+., Ctrl+Shift+R), code lenses, inlay
  hints, document links, highlighted occurrences, semantic colors, and
  changes right before a save (three seconds at most).
- Decorations take text and hovers per range (`renderOptions`), which is
  how extensions such as Dependi show versions next to dependencies.
- VS Code's own Git extension (`vscode.git`), which others ask for by name,
  has a stand-in (`host/git.ts`): repositories of the open folder with their
  branch and remotes, their commits, and a file as it was in one. It only
  reads, leaves out the email addresses of authors, and is not there while
  CreaCore's Git module is off.
- A hover that takes longer than 0.7 seconds shows that it waits, for two
  minutes at most: a language server that goes through a big folder first
  answers late, and showing nothing looks like it is not supported. Links
  in hovers to files on this computer open in the editor; those to files on
  a server stay text.
- The status bar has one place for passing messages
  (`setStatusBarMessage`), as in VS Code: a new one replaces the last.
- **Commands** are looked for in one order, wherever they come from (a
  button, a link, a shortcut, an extension): VS Code's own
  (`host/builtin-commands.ts`), the extension that declares it, CreaCore's,
  then the hosts, for those an extension only makes in code. Extensions in
  the sandbox do not reach the Node.js host by that last step. A command
  nobody has says so when the user asked for it. An extension that wants
  another one installed gets it only after the user agrees.
- **Submenus** are submenus in context menus. Views show their items in the
  menu itself.
- **Places that are no files** (`jdt://…`, a class in a library) open
  read-only, with the text their extension gives (`addressOpeners`).
- **Terminals an extension draws** (`Pseudoterminal`) are sessions of the
  Terminal module without a shell. **Tasks** (`host/tasks.ts`) run as child
  processes of the Node.js host and show in such a terminal, so programs
  notice that it is no real one (some leave out colors). "Extensions: Run
  Task…" lists them. Folders' own `tasks.json` files are not read.
- **Editors for kinds of files** (`customEditors`,
  `registerCustomEditorProvider`) are choices in "Open With…". They open by
  themselves only where CreaCore has just the code editor, unless
  `vscode.customEditors` says otherwise, and they are not registered with
  Windows. One that shows text works on a text document like any other, also
  when the same file is open as code. One that keeps the file itself undoes,
  saves and backs it up through the extension (`host/custom-editors.ts`).
  With Node.js, the folder has to be trusted first. While a page has the
  keyboard, only a short list of shortcuts reaches the app, as a page could
  claim that any key was pressed.
- Extensions another one builds on start first; missing ones are offered.
- Also implemented: commands, messages, quick picks, input boxes, open
  and save dialogs, output channels (to the log), status bar items and
  progress, `workspace.applyEdit` and `TextEditor.edit` (one undo step in
  an open editor), configuration (also read as properties),
  `workspace.fs`, `findFiles`, file watchers, tab groups, mementos,
  storage folders, clipboard, opening web links, and the `vscode.execute*`
  provider commands. Everything else is a stand-in that can be called,
  constructed and read without error, returns a disposable, and is
  recorded; the details tab lists what an extension used that is missing.
  Activation: `*`, `onStartupFinished`, `workspaceContains:`,
  `onLanguage:` (also implied by the languages it contributes) and
  running one of its commands. A failing extension is marked failed; the
  app and other extensions carry on.

**Consequences.**
- Themes, web extensions and language extensions built on
  `vscode-languageclient` work: tested with that client and a language
  server, giving definitions, references, hover, completion, symbols,
  rename and diagnostics. The supported API grows by filling in
  stand-ins, guided by what users' extensions report.
- Node.js extensions run with the user's rights, like in VS Code: they
  can read any file and start programs. The web host stays sandboxed: a
  worker cannot reach Tauri IPC or account tokens. Neither host gets
  tokens. Turning an extension off or removing it restarts its host,
  since code cannot be unloaded.
- Tauri sets its content security policy only on HTML files, so the
  worker script gets none and `new Function` works there. Not yet checked
  in a packaged build; if a webview applies the page's policy to the
  worker, loading reports that as the extension's error.
- `cargo build` alone embeds a stub host script; `bun run dev` and
  `bun run build` (and so `tauri dev` and `tauri build`) build the real
  one first.
- Grammars came later (0066). Not yet: debugging, testing, the source control API, notebooks,
  chat, formatting while typing, secrets kept after
  closing, and editors other than the active one. Settings in a folder's
  `.vscode` are left out on purpose: they could point an extension at a
  program in a folder the user only wanted to look at.

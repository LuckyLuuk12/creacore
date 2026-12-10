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
  palette, single-chord keyboard shortcuts, and setting defaults
  (values live in the `vscode.settings` setting, by full key, as in VS
  Code's settings.json). `package.nls.json` translations are applied.
- **Code**: only an extension's web build (`browser` entry) runs, in a
  dedicated Web Worker (`host/worker.ts`). Its files are read ahead and
  run as CommonJS modules with a `require` that gives each extension its
  own `vscode` module. Implemented: commands, messages, quick picks,
  input boxes, output channels (to the log), status bar items, the active
  editor (text, selections, `edit` through the open CodeMirror editor as
  one undo step), configuration, `workspace.fs`, mementos, clipboard and
  opening web links. Everything else is a stand-in that can be called,
  constructed and read without error, returns a disposable, and is
  recorded; the details tab lists what an extension used that is missing.
  Activation: `*`, `onStartupFinished`, `workspaceContains:`,
  `onLanguage:` and running one of its commands. A failing extension is
  marked failed; the app and other extensions carry on.
- Extensions that need Node.js (`main` only) are not run; their themes
  still work, and their commands explain why they do nothing.

**Consequences.**
- Themes and many small web extensions work now; the supported API grows
  by filling in stand-ins, guided by what users' extensions report.
- The worker cannot reach Tauri IPC, so extension code cannot read app
  state, files outside what the API offers, or account tokens. It can use
  `fetch` like any web extension. Turning an extension off or removing it
  restarts the worker, since code cannot be unloaded from one.
- Tauri sets its content security policy only on HTML files, so the
  worker script gets none and `new Function` works there. Not yet checked
  in a packaged build; if a webview applies the page's policy to the
  worker, loading reports that as the extension's error.
- Not yet: grammars, snippets, views and tree views, webviews, language
  features (completion, hover), multi-chord shortcuts, a Node.js host for
  `main`-only extensions, updates beyond the per-extension Update button,
  and the full selection model for editors other than the active one.

# 0008: Tauri plugins

**Context.** The desktop app should behave like a native application:
- it reopens where it was closed;
- it runs as a single instance;
- it reads and writes user-chosen files;
- it can update itself.

Official Tauri 2 plugins cover all of this.

**Decision.** These plugins are registered in `src-tauri/src/lib.rs`, and
their permissions are in `src-tauri/capabilities/`:

| Plugin | Use |
|---|---|
| `single-instance` | A second launch focuses the running window instead of opening another one on the same state files. Registered first, as the plugin requires. |
| `window-state` | Saves the window's size, position, maximized and fullscreen state on exit and restores them on launch. The open documents, workspace and layout are restored by our own session and workspace state (ADR 0005). Together they reopen the app where and how it was closed. |
| `dialog` + `fs` | Open and save dialogs for theme import and export. Only the read/write-text-file permissions are granted. Paths come from the dialog. |
| `opener` | Opens the application state folder (Developer menu), and web and mail addresses in the browser and mail program. The addresses need an `allow` list of their own: without one, the plugin refuses all of them. |
| `process` | Relaunch after an update. |
| `updater` | Checks for updates, then downloads and installs them (Help > Check for Updates). |
| `log` | Already present: log file plus forwarding to the webview. |

**Updater configuration.** The updater needs a signing key pair and an
update endpoint. Both belong to the person who publishes releases, so they
are not part of the repository. The app registers the updater plugin only
when `plugins.updater` has a `pubkey` and at least one endpoint. Otherwise
"Check for Updates" explains that updates are not configured. To enable it:

1. Run `bun tauri signer generate -w ~/.tauri/creacore.key`. Keep the private
   key secret; CI provides it as `TAURI_SIGNING_PRIVATE_KEY`.
2. Add the following to `src-tauri/tauri.conf.json`:
   ```json
   "bundle": { "createUpdaterArtifacts": true },
   "plugins": { "updater": { "pubkey": "<contents of creacore.key.pub>", "endpoints": ["https://example.com/creacore/{{target}}/{{arch}}/{{current_version}}"] } }
   ```
3. Publish the generated `latest.json` and signed bundles at that
   endpoint. GitHub Releases works.

The release workflow (ADR 0026) does steps 2 and 3 on the build machine
when the repository has the variable `TAURI_UPDATER_PUBKEY` and the secret
`TAURI_SIGNING_PRIVATE_KEY`, so tauri.conf.json in the repository stays
without updater configuration.

The title bar's CreaCore card (ADR 0012) and Help > Check for Updates share
one update state (`app/updates.svelte.ts`). Each window checks quietly once
at startup, so the card can say an update is waiting before it is opened.
Every window may therefore use the updater (`capabilities/updater.json`).
Installing ends all windows: the installing window first has the others save
their state and asks when something there would be lost
(`app/window-restart.ts`).

**Consequences.**
- File access is limited to text files the user picked.
- Window state lives in `.window-state.json` next to the `state/` folder.
- Builds without updater configuration behave normally.

# Plan: WakaTime time tracking

Status: planned, not started. Decision record to write when it is built:
0027.

## Goal

Track time spent per project folder in WakaTime, like the editor plugins
do, but only for projects the user agreed to.

## How WakaTime works

- Editor plugins do not talk to the API themselves. They run
  `wakatime-cli` with one *heartbeat* per event:
  `wakatime-cli --entity <file> --plugin "creacore/<version> creacore-wakatime/<version>" --project <name> --project-folder <root> --category <coding|designing|...> [--write] [--lineno N --cursorpos N]`.
- The CLI reads the API key from `~/.wakatime.cfg` (`[settings] api_key`),
  queues heartbeats offline and sends them in batches.
- Plugins send a heartbeat when the file changes, when the user saves
  (`--write`), and otherwise at most every 2 minutes for the same file.
- `wakatime-cli --today` prints today's total for a status bar item.

## Design

**Native side (`src-tauri/src/wakatime.rs`)**
- Locate the CLI: `~/.wakatime/wakatime-cli-<os>-<arch>[.exe]` (where the
  official plugins install it), then `PATH`.
- If it is missing, offer to download it from the WakaTime GitHub
  releases, asking first (it is an executable from the internet), and
  verify the release checksum.
- Command `wakatime_heartbeat(heartbeat)` spawns the CLI without a console
  window and does not wait for it. A small queue keeps at most one
  process running.
- `wakatime_today()` and `wakatime_api_key_set()`. Writing the API key to
  `~/.wakatime.cfg` happens only on the user's request (setting up from a
  dialog); the key is never sent to the webview after it is stored.

**Module (`src/lib/modules/wakatime/`)**
- Activity sources:
  - the active document changes (entity = its file);
  - text edits and image strokes, throttled to 2 minutes per file;
  - saves (`--write`).
- Category from the editor type: code and text are `coding`, the image
  editor and compare `designing`, the document viewer `browsing` (WakaTime
  calls it browsing), theme editor `designing`. Files outside the project
  folder are ignored.
- Consent per project (the main point): the first time a folder is opened
  with WakaTime set up, a notification in the bottom right asks "Track
  time for <project> in WakaTime?" with **Track**, **Not this project** and
  **Never ask**.
  - The answer is stored in `wakatime.projects` (path to `track` or
    `ignore`); "Never ask" sets `wakatime.askForNewProjects` to false and
    ignores new projects.
  - Nothing is sent before the user answers.
  - The command **WakaTime: Track or Ignore This Project** changes the
    answer later.
- Settings:
  - `wakatime.enabled`
  - `wakatime.askForNewProjects` (default true)
  - `wakatime.defaultForNewProjects` (`ask`, `track` or `ignore`)
  - `wakatime.projects`
  - `wakatime.hideFileNames` (passes `--hide-file-names`)
  - `wakatime.projectName` override per project
- Status bar: today's total for tracked projects (from `--today`,
  refreshed every 5 minutes), "Not tracked" for ignored ones; click opens
  the dashboard or the project menu.
- Discord's hidden projects (ADR 0025) are not linked to this; they are
  separate choices.

## Tests

- Heartbeat throttling and category mapping as pure functions (vitest).
- Consent states: unknown project prompts once, answers persist, ignored
  projects send nothing.
- Rust: CLI path resolution and argument building (no process spawned).

## Open questions

- Count time in the graphics editor without a file (new unsaved images)?
  Proposed: no entity, no heartbeat.
- Secondary windows: each window sends heartbeats for its own active
  document; WakaTime merges overlapping time itself.

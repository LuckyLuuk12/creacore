# 0025: Discord Rich Presence

**Context.** Users want their Discord status to show what they are working
on in CreaCore, the way editor plugins do for VS Code.

**Decision.**
- A `discord` module (category Integrations, on by default, can be turned
  off in the Plugins editor) talks to the Discord app on the same computer
  through its local IPC pipe, with the `discord-rich-presence` crate in
  `src-tauri/src/discord.rs`. CreaCore itself sends nothing over the
  network.
- Commands: `discord_update(clientId, presence)` connects on demand, skips
  an activity identical to the last one (Discord allows 5 updates per 20
  seconds) and reconnects once when the pipe broke; `discord_disconnect`
  clears the activity. Blocking pipe I/O runs on `spawn_blocking`.
- The activity reads, for example, "Editing main.ts" and "Project:
  creacore", with the time since the folder was opened. The wording comes
  from the editor type (`presence.ts`: editing an image, comparing images,
  reviewing changes, reading a document, designing a theme). After
  `discord.idleMinutes` without typing or clicking it shows "Idle".
- Privacy settings: `discord.showFileName`, `discord.showProjectName`,
  `discord.showRepositoryButton` (off by default; a "View Repository"
  button for origin remotes on GitHub, GitLab, Bitbucket or Codeberg,
  without credentials) and `discord.hiddenProjects`, folders shown only as
  "Working on a private project" (command **Hide or Show This Project in
  Discord**). The status bar item (shown while the setting is on) opens a
  menu to pause for the session or hide the project.
- The Discord application id (which gives the activity its name, "Playing
  CreaCore", and its art) comes from the `discord.applicationId` setting,
  or else from `CREACORE_DISCORD_CLIENT_ID` at build time (a repository
  variable in the release workflow, ADR 0026). Without either, the module
  does nothing and its tooltip says so. The large image is an art asset
  name (`discord.largeImage`, default `logo`) or an https address.
- With several windows the focused one owns the activity: windows in the
  background do not send updates, and focusing a window sends its state.
  A secondary window closing does not clear the activity.

**Consequences.**
- The publisher creates the Discord application once
  (discord.com/developers, name it "CreaCore", upload an art asset named
  `logo`) and sets its id as `CREACORE_DISCORD_CLIENT_ID`.
- Nothing shows in the browser preview; the module only runs in the
  desktop app.
- When Discord is not running the module tries again every 30 seconds.

# 0075: Developer Mode

**Context.** People who make plugins want to inspect and debug what CreaCore
shows. The developer tools were in debug builds only: in a release, Toggle
Developer Tools in the Help menu did nothing.

**Decision.** The setting **CreaCore Developer Mode** (`developer.mode`), off
by default. It needs no plugin: Tauri has the tools behind its Cargo feature
`devtools`, which is on now.

- **Off is off.** Windows are made without the tools, so the web view's own
  F12 and Inspect do nothing, and the command and its menu item are not
  offered. For this, `open_main` makes the main window instead of Tauri
  (`create` is false in `tauri.conf.json`): it reads the setting first.
- **F12** and Ctrl+Shift+I open them. In text editors F12 stays Go to
  Definition, whose command is registered later and so goes first.
- **When it works.** On Windows right away, also in windows made without the
  tools; only Inspect in the menu of the web view waits for a new window. On
  macOS and Linux a window has them from its start or not at all, so CreaCore
  offers to restart.
- **Debug builds** always have them. Phones have them in debug builds only.

**Risk.** Code pasted in the console can do everything CreaCore can, and
opened files stay as closed off as before (ADR 0065). The setting warns about
pasting. It is no border against programs on the same computer: those can
change the settings file, but could already do as much without it.

**macOS.** The feature uses a private interface of the system, which the Mac
App Store does not allow. CreaCore is not in it.

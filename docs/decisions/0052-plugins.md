# 0052: Plugins made by others

**Context.** ADR 0006 left public plugins for later. A plugin is code of
someone else, so it must not get what CreaCore itself can do.

**Decision.** A plugin is a folder or `.ccplugin` file (a zip) with
`creacore.json` and one script. `modules/plugin-host` runs it.

- **Closed off.** The script runs in a worker inside a sandboxed frame
  without an origin, whose policy allows no connection. An endless loop does
  not stop the app. The frame's only script is allowed by its hash
  (`frame.ts`), also in the policies of the app and the web version.
- **One border.** All a plugin can do goes through `api.ts`, which checks
  every request against the permissions the person agreed to: the active
  editor, reading files, writing files, the clipboard, and each internet
  address by name (https, desktop app only, redirects checked too).
- **Off limits:** hidden files, links, and anything outside the open folder.
- **Drawing.** Plugins describe panels and viewers as data (`tree.ts`);
  nothing is taken as HTML.
- **Consent.** Installing shows the permissions. A new version that wants
  more asks again. Plugins in development reload only on command.
- Each plugin is a module of its own, so it can be turned off in Plugins.

**Not yet.** A gallery, signatures and updates: the author's name in a
plugin is not checked, and the install dialog says so.

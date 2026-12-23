# 0031: Opening files from Explorer, and registering for file types on Windows

**Context.** CreaCore could not be chosen as the app that opens a file
type, and files passed on the command line (a double-click in Explorer)
were ignored. Many apps that register as the default for pictures make
Explorer stop showing thumbnails; CreaCore must not.

**Decision.**
- Files and folders on the command line open in the main window once
  it is ready (`launch_paths`). A second launch while CreaCore runs
  passes its files to the running window (single-instance plugin,
  `creacore://open-paths`). Folders open as the project.
- Module `file-types` registers CreaCore on Windows, for the current
  user, for every extension an editor opens plus the code editor's
  languages (programs and scripts such as `.exe` and `.bat` never). Per
  extension: a `CreaCore.<ext>` ProgID, an entry in the extension's
  `OpenWithProgids`, `Applications\creacore.exe\SupportedTypes`, and
  the app's `Capabilities` in `RegisteredApplications`, so it shows in
  "Open with" and Settings > Default apps. The extension's own default
  is never changed: Windows lets only the user pick the default.
- Each ProgID carries the thumbnail and preview handlers Windows already
  uses for the extension, found in the order Explorer looks (the user's
  current default class, the extension's class, the extension,
  `SystemFileAssociations` for it and for its perceived type), with
  Windows' photo and video providers as a fallback. Windows keeps those
  handlers on its own classes (`.jpg` on `jpegfile`), which is why a
  ProgID without them loses thumbnails.
- Files without a thumbnail show the icon of their type, the same one as
  in CreaCore's explorer. At first every ProgID had CreaCore's logo,
  which made all those files look alike. The webview passes the SVGs, the
  app draws each into an `.ico` (16 to 256 pixels) in `file-icons` in
  its local data folder; removing the registration removes them. Which
  icons these are can be chosen since ADR 0063.
- Registration runs a few seconds after startup and rewrites nothing
  when the executable and the list are unchanged. A setting turns it off
  (and removes it); commands register, remove, or open Default apps on
  CreaCore's page. Development builds register only through the command.
  The NSIS uninstaller runs `creacore.exe --unregister-file-types`.

**Consequences.**
- Choosing CreaCore for pictures keeps their thumbnails and previews.
- The MSI installer has no uninstall hook; the registration stays after
  uninstalling unless "Remove CreaCore From Open With" ran first.

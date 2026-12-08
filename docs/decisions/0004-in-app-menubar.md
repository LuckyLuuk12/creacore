# 0004: In-app menubar

*The decoration part is superseded by ADR 0012: the menu bar now sits in a custom title bar by default.*

**Context.** The menubar must show dynamic, context-dependent state:
- checkmarks, such as the theme and which panels are visible;
- items that are enabled or disabled through when-expressions;
- module contributions that appear at runtime.

It must also look the same on every OS.

**Decision.**
- Render the menubar in the webview from the `MenuRegistry`
  (`menubar` → submenus → items bound to commands).
- Keep native window decorations; there is no custom title bar yet.

**Consequences.**
- On macOS the global app menu is not populated yet. A follow-up can mirror
  the same `MenuRegistry` into a Tauri native menu, because menus are plain
  data.
- A custom title bar that merges the menubar into the window frame can come
  later without changing the registry.

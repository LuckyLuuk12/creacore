# 0012: Menu bar merged into a custom title bar; vertical toolbar

**Context.** The menu bar took a row of its own under the native title
bar, and the toolbar was a horizontal row under it. Users asked for the
layout of VS Code: menus inside the title bar and a vertical toolbar on the
left. Both must remain configurable. This supersedes the "keep native
decorations" part of ADR 0004.

**Decision.**
- The window is created without decorations (`tauri.conf.json`). The
  `window.titleBar` setting (default `custom`) decides the frame at startup
  and live:
  - `custom`: the title bar row holds the brand (logo and name in the
    brand gradient; clicking it opens a card with the version, Check for
    Updates and Update Now, and a dot marks a waiting update), the menu bar, the active
    document and workspace, and on Windows and Linux minimize, maximize
    and close buttons. A document backed by a file shows its full path
    instead: clicking it shows the file in the system file manager, and a
    button beside it copies the path. The folder part is cut from the start
    when space runs out, so the file name stays readable. Empty space carries `data-tauri-drag-region`, so it
    drags the window and double-clicking maximizes. On macOS the window
    keeps its traffic lights with an overlay title bar style, and the row
    leaves room for them.
  - `native`: operating-system decorations come back and the row is only
    the menu bar.
- The `workbench.toolbar.position` setting (default `left`; also `right`
  and `top`) places the toolbar. On the side it is a vertical bar of
  `--cc-size-activitybar`: start items at the top and end items at the
  bottom. The toolbar's context menu changes the position. Widgets read
  the axis through `getToolbarOrientation()`; the workspace selector
  becomes an icon.
- Toolbar items can declare `toggled`, a when-expression that shows them
  pressed. Panel buttons use `panelShown.<id>`: the panel is the front tab
  of an expanded group. Toggling a shown panel collapses its group, so the
  layout keeps its place (like an activity bar). Opening a panel in a
  collapsed group expands the group.
- Window state restore excludes decorations, so it never overrides the
  setting.

**Consequences.**
- Resizing an undecorated window relies on Tauri's resize borders.
- `capabilities/default.json` allows the window calls the title bar needs
  (decorations, shadow, title bar style, minimize, maximize, dragging).

# 0020: Layouts follow the active editor; more windows

**Context.** The Graphics layout had to be picked by hand from a toolbar
button, and it kept its placeholder Layers and Properties panels while a
code file was open. People also want to see recent folders on the Welcome
page and open one next to the current window.

**Decision.**
- A layout can name the editor types it is made for
  (`WorkspaceDescriptor.editorTypes`; Graphics: the image editor). With
  `workbench.layoutFollowsEditor` (on by default) the app switches to that
  layout while such an editor is active, and back to the last layout the
  user chose otherwise. The switch is debounced so restoring a session or
  closing several tabs switches once.
- The Layout Selector leaves the default toolbar. Layouts can still be
  chosen from the status bar, Quick Open and the Welcome page. The title
  bar's Layout menu was removed later: opening or creating something picks
  the layout, so choosing one is rarely needed. Reset Layout moved to
  View > Appearance.
- Placeholder panels are not registered. Graphics keeps a Properties panel
  that shows the active image's size, format, file size and pending edits.
- **New Window** and **Open Folder in New Window** open another window
  (`window_open`, labels `window-N`). It copies the main window's
  configuration and receives its folder through an initialization script
  (`window.__CREACORE_WINDOW__`). In the browser a `?window=1&folder=`
  query does the same.
- Secondary windows share settings, themes, accounts and other
  preferences, but keep window state to themselves (`WindowScopedStorage`):
  `workspaces`, `project` and `explorer` are read from the main window's
  copy and never written back, and `session` starts empty. Closing a
  secondary window asks about every unsaved document, because its session
  is not restored.
- Each editor group has a "..." menu at the end of its tab strip: Close
  All, Close Saved (tabs without unsaved changes), Close All Editors when
  there are several groups, Split Right and Down, and Move Editor into New
  Window. Close Saved is also a palette command for every group.
- An editor tab dropped outside the window, or **Move Editor into New
  Window** on its context menu, opens a new window on the same folder at
  the drop point and moves the document there. It travels as the same
  state the session stores (unsaved text included) through `window_open`'s
  initialization script; undo histories are written first so the new
  window picks them up, and unsaved image edits are kept rather than
  stepped back. `window_open` is async, since building a window from a
  synchronous command deadlocks on Windows.
- The Welcome page lists recent folders in one column that fills the
  page height; what does not fit is behind "More…". Each row reopens the
  folder, opens it in a new window or removes it from the list.

**Consequences.**
- Preferences changed in a secondary window reach the main window at its
  next start, not live.
- Folders opened in a secondary window are not added to the recent list,
  and favourites starred there are not kept.
- Tabs cannot be dragged back between windows yet; use the explorer or
  Move Editor into New Window.

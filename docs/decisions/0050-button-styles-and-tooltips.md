# 0050: Own tooltips, button styles and more themes

**Context.** The browser's tooltips appear late and cannot be styled. Some
people want labels on buttons, others only icons. There were two themes.

**Decision.**
- One component (`shell/Tooltips.svelte`) shows the `title` of whatever is
  under the pointer. Buttons keep writing a plain `title`, so nothing has to
  opt in and screen readers see no difference. The delay is a setting
  (`workbench.tooltipDelay`); moving on to the next button shows its tooltip
  at once.
- `IconButton` shows an icon, an icon with text, or text only. The choice is
  made in the right-click menu, for one button or all buttons of its place
  (`shell/customize/button-display.ts`).
- Built-in themes are short palettes from which every design token is worked
  out (`core/theme/builtin-themes.ts`), so a new token needs one line there
  and not one per theme.
- The middle mouse button on the tab bar always closes the tab
  (`workspace/dockview/tab-wheel.ts`); the browser's scrolling mode never
  starts there.
- Shortcuts may have two steps (`Ctrl+K Ctrl+T`), which replaces the "no
  chords" of ADR 0007.

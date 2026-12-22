# 0055: Less clutter in the toolbar

**Context.** With more modules the toolbar filled up with buttons that many
folders have no use for.

**Decision.**

- **Special modules are off** until a file or folder is opened that they are
  for. Then they are offered, each once (`suggest-plugins.ts`).
- **Buttons without use are left out.** A toolbar item can name what it
  `needs` as a when-expression, such as `folderHas.media`. Modules register
  the kinds of files they look for with `app.contents`, which looks through
  the open folder and again after changes. A folder too large to look through
  counts as having everything. A button whose panel is open stays.
- **Buttons for some folders come last.** Items marked `situational` stand
  after the others, behind a space of their own that shows only while there
  are buttons on both sides. They are on by default (not on phones), since
  they appear only where they are of use.
- **The person decides.** `workbench.toolbar.hideUnused` turns this off, and
  "Always Show" in the toolbar's menu keeps one button.
- **Spaces.** Empty spaces, with or without a line, can be added between
  buttons, dragged, sized and removed. They are part of the saved
  customization of the toolbar (ADR 0009).

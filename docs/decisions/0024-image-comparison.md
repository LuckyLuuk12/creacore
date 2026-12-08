# 0024: Image comparison

**Context.** When a game updates its assets, users want to see exactly
which pixels changed between two versions of an image.

**Decision.**
- The graphics module registers a `graphics.compare` editor. It opens from
  the explorer (**Compare Images** with two images selected,
  **Compare With…** with one), from an image tab's context menu, from the
  image editor's toolbar, and by dropping an image tab onto another image
  (its tab or the middle of its editor; hold Shift to move the tab
  instead). Modules take over such drops with
  `editorArea.addDropHandler`.
- The image picker uses Quick Open's cached file list and its fuzzy
  matcher: case-insensitive, on the file name, or on the path when the
  query has a slash. Images with the same name come first, and at most
  100 are shown.
- Modes: side by side, difference (green added, red removed, orange
  changed, unchanged pixels faded), swipe with a draggable divider, and
  fade. Changed pixels can be outlined in every mode. A tolerance slider
  ignores small differences. Zoom, pan and the pixel grid are shared by
  both sides; hovering shows both pixel colours.
- Images of different sizes are compared from the top-left corner over
  the larger size. SVGs are rasterised at their own size (512 px when they
  state none).
- The compare editor belongs to the Graphics layout, and a session
  restores it from the two paths.

**Consequences.**
- Both images are read from disk, so unsaved edits are not part of a
  comparison.
- Comparing against git history (for example HEAD) is not built in yet.

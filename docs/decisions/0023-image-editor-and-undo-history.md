# 0023: Paint-style image editor and undo history that outlives tabs

**Context.** The image editor (ADR 0017) could view images and apply a few
whole-image edits. Users want a paint program: brushes, fill, shapes, text,
selections, colour palettes, resizing and a pixel grid, plus a way to see
which pixels changed between two versions of an asset (for example after a
Minecraft update). Undo should keep working after a tab is closed and,
ideally, after a restart.

**Decision.**
- The image document's source of truth is a canvas (`ImageModel.canvas`).
  The view draws it with Canvas2D: a checkerboard or white background, the
  image, the stroke in progress, floating pixels, a pixel grid from 600%
  zoom, the selection and the brush outline. PixiJS is no longer used and
  was removed from the dependencies.
- Tools (`painter.ts`): select, crop, pencil, brush, soft brush, spray, marker,
  eraser, bucket fill (tolerance, connected or global), colour picker,
  shapes (line, arrow, rectangle, rounded rectangle, ellipse, triangle,
  diamond, star, hexagon; outline in the primary colour, fill in the
  secondary), text (font, size, bold, italic) and pan. Size, opacity,
  hardness and smooth edges are per tool. A stroke paints on a layer and
  is composited once, so opacity does not build up inside one stroke.
- The Text tool draws a text box: drag to size it, or click for a box a
  few words wide. Lines wrap to the box's width; the box grows downwards to
  fit. Its round handles resize it and its frame moves it, while the text
  field keeps focus. Clicking outside (or Ctrl+Enter) places the text with
  the same wrapping; Esc discards it.
- The Crop tool (C) shows a frame over the image, starting from the
  selection or the whole image: drag its edges and corners, move it, or
  drag a new one; Shift or an aspect preset (original, 1:1, 4:3, 16:9 and
  others) keeps its shape, and the options bar edits it in numbers. Enter,
  double-clicking inside it or Crop applies it; Esc resets it.
- Image operations: resize in the Properties panel (current width and
  height, pixels or percent, Lock aspect ratio, Resize image with canvas or
  grow the canvas around an anchor), also by dragging the round handles on
  the image's corners and edge midpoints with the same two options (Shift
  inverts the ratio lock while dragging; the opposite edge stays put). The
  two options are paint settings, so the panel and the handles agree. Then rotate, flip, crop to selection, effects (grayscale, invert, sepia, brightness, contrast, blur,
  sharpen, posterize, pixelate, outline, remove colour), and a transparent
  canvas toggle (off flattens onto white when saving). Copy, cut and paste
  use the system clipboard; pasted pixels float until committed.
- Paint settings and the colour lists (favourites, custom colours) are
  stored in the `paint` state document and shared by all image editors.
  The Colours panel edits the primary or secondary colour with a
  saturation and brightness square, hue and opacity sliders and a hex
  field, picks from the image (the colour picker tool) or anywhere on the
  screen (the EyeDropper API, where the webview has it), and shows default
  colours, favourites, the colours found in the image and custom colours
  in collapsible sections.
- "In this image" is the image's palette, not its exact colours (a photo
  has tens of thousands): `extractPalette` returns up to 8, 16, 32 or 64
  colours (`paletteSize`) that differ clearly from each other (Lab ΔE 14,
  lowered step by step to 6 when too few are found), ordered by how much
  of the image they cover, with the coverage shown in a strip and in each
  swatch's tooltip. Similar colours are binned, seeded from the most
  common bins and refined with a few k-means rounds. Images with no more
  colours than asked keep their exact colours. Images over 1M pixels are
  sampled. "+ Custom" adds the palette to the custom colours.
- Undo steps are reversible patches (the changed rectangle before and
  after), so memory grows with what changed rather than the image size.
  The in-memory budget is 384 MB.
- Ctrl+Z and Ctrl+Y (also Ctrl+Shift+Z) are the commands `graphics.undo`
  and `graphics.redo`, bound while an image editor is active and focus is
  not in a text field. They work after clicking the options bar, an
  effect or a side panel, not only while the canvas has focus.
- `UndoHistoryStore` (`app.histories`) keeps histories by file and kind
  (`image`, `text`):
  - an open editor `track`s its file and reports `changed`; writes are
    debounced and flushed on shutdown;
  - a closing editor `keep`s its live history in memory, which the next
    editor for the file `take`s back; memory is cleared when the folder
    closes;
  - otherwise an editor `read`s the stored blob from an earlier session.
  Blobs are written by `history_read`, `history_write`, `history_delete`
  and `history_prune` into `<state dir>/history` (IndexedDB in the
  browser) and expire after 30 days.
- Image histories store their patches as PNGs in a small binary container
  (`CCH1`). They are used only if the file's hash still matches. Closing a
  tab without saving first steps back to the saved state, so the
  discarded edits can be redone; after a restart, unsaved edits come back.
- Text editors store CodeMirror's history (`historyField`) as JSON and use
  it only when the text still matches.
- Workspace layouts remember which default panels they have offered
  (`offered` in the `workspaces` document), so a panel a module adds to its
  default layout later (here, Colours) appears once in saved layouts too.

**Consequences.**
- Huge histories are trimmed: 384 MB in memory, 64 MB stored per image,
  16 MB per text file.
- Vector images (SVG) stay view only; convert them to PNG to edit.
- Saving writes PNG data; other raster formats are re-encoded by the
  existing `image_write` path.

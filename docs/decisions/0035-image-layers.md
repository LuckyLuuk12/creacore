# 0035: Image layers and layered PNG

**Context.** The image editor edited one bitmap. Users want layers: draw
on top of an image without changing it, show and hide parts, reorder
them, and find the layers again when they reopen the file. Opening an
ordinary image must stay as simple as before.

**Decision.**
- `ImageModel` holds `layers` (bottom first) and `activeId`. An opened
  image is one layer, "Image"; with one layer nothing changes for the
  user. `model.canvas` is the active layer, so every tool, effect,
  selection and paste works on the layer that is highlighted in the
  Layers panel. Size changes (resize, rotate, flip, crop) apply to all
  layers. The colour picker and the palette read the merged image, as
  shown.
- Every layer action (new, duplicate, delete, reorder, show/hide,
  opacity, rename, merge down, flatten) is an undo step. Pixel steps
  name their layer; layer steps keep the layer stack before and after,
  with pixels only for the layers the step changes. The stored history
  (`v: 2`) keeps both kinds; `v: 1` histories still load. A history is
  only adopted when the file holds the layers it was saved with.
- Merge Down keeps the look: both opacities go into the pixels and the
  result is fully opaque. Hidden layers cannot be merged down.
- **Layered PNG.** PNG files keep their layers: the file is the merged
  image as an ordinary PNG, plus one private chunk `crLY` (ancillary,
  unsafe to copy) with a JSON header and each layer as PNG. Other
  programs show the merged image. The header holds a hash of the merged
  image data, so layers a program kept after changing the pixels are
  ignored and the file opens as one layer.
- Other formats cannot keep layers: saving writes the merged image, the
  layers stay while the image is open, and a notification offers a
  layered PNG copy.
- The Layers panel is a tab beside Properties in the Graphics layout
  (top layer first, drag to reorder, double click or F2 to rename).
  Ctrl+Shift+L adds a layer, Ctrl+E merges down.

**Consequences.** A layered PNG is larger than a flat one (merged image
plus every layer). Blend modes, layer groups and masks are not part of
this; the chunk header has a version for later additions. Import and
export of a common layered format (OpenRaster, PSD) is left open.

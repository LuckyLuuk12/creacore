# 0040: Video editor: higher limits, placing pictures, text and effects

**Context.** Volume stopped at 200% and speed at 16× (4× in the slider),
and pictures could only be fitted into the frame. Users need much louder
sound, speeds like 50×, and to crop, move, scale and turn pictures, add
text and simple effects.

**Decision.**
- Volume goes from 0 to 50000% (gain 500). Sliders and the line on sound
  clips use a level: the lower half is 0 to 100%, the upper half rises
  evenly in decibels, so small and huge boosts are both easy to set. The
  preview plays sound through Web Audio gain nodes (the `media` scheme
  already allows cross-origin reads), so boosts are heard there too.
- Speed goes from 0.05× to 100×, on a slider even in ratios. The export
  chains `atempo` as before. Players cannot play beyond 1/16× to 16×, so
  the preview shows such clips by seeking frame by frame, without sound.
- Picture clips (video, image, text) get an optional transform: position
  (offset of the picture's centre from the frame's), scale (1 is fitted
  into the frame), rotation, opacity, flips and crop (fractions of the
  picture, cut in place). Rotation and flips turn the visible part around
  its own centre. The math is in `layout.ts`, shared by the preview (CSS
  position, `clip-path`, `transform`) and the export, and unit tested.
  Cropping a turned picture shifts it back so the rest stays in place.
- Effects per picture: brightness, contrast, saturation and blur, matching
  CSS filters (FFmpeg uses `colorchannelmixer` and `lutrgb` with the same
  formulas, `gblur`), and fades in and out of its opacity.
- Text clips live on video tracks without a file. The text is drawn on a
  canvas at frame resolution (font, size, colour, bold, italic, alignment,
  outline, shadow, box); the preview shows that picture and the export
  sends the same PNG (as a data URL, written to a temporary file by Rust),
  so what is seen is what is rendered. They take the same transforms and
  effects.
- The preview is editable: clicking a picture selects it; handles move it
  (snapping to the frame's centre and edges, Alt to turn snapping off),
  scale it from the corners, turn it with a knob (Shift: 15° steps) and
  crop it from the sides. Each drag is one undo step. The Clip panel has
  the same settings as numbers and sliders, plus Fit, Fill, Centre, Flip
  and Reset.
- The export gets a geometry per picture from `flatten` (crop, scaled
  size, centre, rotation, opacity, flips, effects, fades). FFmpeg crops,
  scales, converts to RGBA, applies the effects, flips, rotates with a
  transparent background, fades the alpha and overlays the result with its
  centre in place. Pictures whose size is unknown keep the old fitting.

**Consequences.** Projects saved before keep working (no transform means
fitted, as before). Very loud settings clip, as they would anywhere.
Not done: keyframed motion, transitions between clips, text animation.

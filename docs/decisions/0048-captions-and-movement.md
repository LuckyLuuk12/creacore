# 0048: Captions, movement and preview copies in the video editor

**Context.** ADR 0040 left out keyframes, transitions and text animation,
and ADR 0029 noted that moved media breaks clips. Captions had to come from
another program.

**Decision.**
- **Captions** of a file on the timeline keep that file's own times, so they
  move, are cut and change speed with the clip. SRT and VTT are read and
  written; captions can be burned into the export.
- **Speech to text** runs on this device: Whisper through transformers.js in
  a worker, as Remove Background does (ADR 0039). The model is downloaded
  from huggingface.co on first use, after asking and with its size shown.
  Silence is cut out first, because Whisper makes up words for it.
- **Movement**: keyframes for place, size and opacity, and a way in and out
  per clip. The preview asks for each moment; the exports get the same
  movement as points with straight lines in between (`video/motion.ts`), so
  both show the same.
- **Moved media**: when one file is found again, others that moved the same
  way are found with it (`video/moved.ts`).
- **Preview copies**: small copies of large files for smooth editing
  (`video_preview_copy`, desktop only). Exports always use the originals.
- **Cutting by text** (`cutWords`, `pauses`, `cutOut`): a caption, or the
  words selected in it, can be cut out of the video, and long pauses between
  captions shortened. All tracks are cut and close up. When a word inside a
  caption is said is estimated from the length of the text.

**Consequences.** Speech to text is slower without WebGPU, as in
browsers that cannot use it: about half as long as the sound itself on a
fast computer, longer on phones. The runtime (`core/ml/runtime.ts`, shared by
all models) is loaded from the app's own files (`env.useWasmCache = false`): from the library's cache it would start
from a blob URL, which the content security policy blocks.

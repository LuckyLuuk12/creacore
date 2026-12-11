# 0039: Remove Background in the image editor

**Context.** Users want to cut the subject out of a picture, as Canva does:
one click for an automatic result, then brushes to fix it, and usually a
new file instead of changing the picture itself.

**Decision.**
- The automatic part is BRIA's RMBG-1.4 segmentation model, run with
  transformers.js on ONNX Runtime Web in a Web Worker
  (`background/remove-worker.ts`), so the editor stays responsive. It
  returns a soft foreground mask at the picture's size. With WebGPU and
  half-precision shaders it uses the fp16 model (88 MB) and takes about a
  second; otherwise the 8-bit WebAssembly model (44 MB, single-threaded,
  since the app has no cross-origin isolation).
- The model is downloaded from Hugging Face on first use, with progress,
  and kept in the browser cache. The ONNX Runtime WebAssembly ships with
  the app (about 26 MB). The CSP allows `huggingface.co` and `*.hf.co` for
  `connect-src` and `'wasm-unsafe-eval'` for scripts. Pictures never leave
  the computer.
- "Remove Background" (toolbar button and command) covers the editor with
  its own view: the cut-out of the active layer on a checkerboard, white or
  black, optionally with the removed parts shown faintly, and the original
  while O is held. Four brushes edit the mask (`background/mask.ts`): Erase
  and Restore change everything under them; Magic Erase and Magic Restore
  only change pixels whose colour is within a tolerance of the colour under
  the brush centre, like a background eraser. Brushes have size and
  hardness; Alt swaps erase and restore. The view has its own undo and a
  reset to the automatic result.
- The result is exported as a new PNG ("name (no background).png", with a
  save dialog in the app), applied to the layer, or added as a new layer
  above it. Applying is one undo step in the image history and turns on the
  transparent canvas.

**Consequences.**
- The first use needs a network connection; later uses work offline as
  long as the browser cache keeps the model.
- RMBG-1.4 is licensed for non-commercial use, which fits this app's
  private use.
- While the view is open the editor's own commands (undo, layers) are off.

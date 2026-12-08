# 0017: Opening files by type; the image editor

**Context.** Every file opened in the text editor, so a PNG showed as
garbage. Images should open in the graphics module's 2D editor, and other
editors (video, audio) will want their own file types later.

**Decision.**
- An editor type declares the files it opens: `files: { extensions,
  priority, open(path) }` on its descriptor. Priority is `default` (the
  preferred editor for those extensions), `option` (only offered by Open
  With) or `fallback` (when nothing else matches).
- `app/editor-resolver.ts` picks the editor: an open document of the file
  first, then the `workbench.editorAssociations` setting (glob to editor
  type, such as `{"*.svg": "text.file"}`), then the default, then the
  fallback. `file.openPath` (used by the explorer, git and Quick Open) goes
  through it; **Open With…** lists every editor that can open the file and
  can save the choice as the default for its extension.
- The code and text editor is the fallback for any file. A file that is
  not UTF-8 text is refused with a message that points to Open With.
- The graphics module registers `graphics.image`, the default for image
  files. It is the start of the 2D editor from the design (PixiJS): zoom
  (wheel, buttons, keys), pan, fit, pixel-sharp zoom, rotate and flip, and
  saving in the file's own format. Rust (`image_read`, `image_write`)
  passes formats the webview can show straight through and converts TIFF,
  TGA, QOI and PNM to PNG for display; edits are encoded as PNG and written
  back in the original format. SVG, GIF and AVIF are view only.
- Image bytes travel as raw IPC bodies (`tauri::ipc::Response` and a raw
  request body with the path in a header), not as JSON arrays or base64.
- New files: `graphics.newImage` (a transparent 1024 by 1024 PNG) and
  `file.newTextFile` create `Untitled.png` / `Untitled.txt` (or
  "Untitled 2", ...) in the root of the open folder and open them. Without
  a folder they open untitled, and Save asks where to put them. The empty
  editor area shows both as large "NEW IMG" and "NEW TXT" buttons either
  side of the logo and a few shortcuts; they are in the File menu too.

**Consequences.**
- New editors only declare their extensions; nothing else changes.
- Drawing tools, layers and the Properties panel content are still to come
  (Phase 6 continues). Saving an animated GIF would lose frames, so GIFs
  are view only for now.

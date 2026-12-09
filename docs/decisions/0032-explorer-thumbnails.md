# 0032: Thumbnails and hover previews in the explorer

**Context.** File names alone are often not enough to find a picture or
video; users want to see them in the explorer, as in the system's file
manager.

**Decision.**
- Pictures and videos show a small preview in place of their icon, and
  resting the pointer on one shows a larger preview beside the row (the
  path, real size and file size below it). Videos the webview plays run
  muted in a loop there. Both are settings (`explorer.thumbnails`,
  `explorer.hoverPreview`), on by default; the native tooltip is left
  out for those rows so the two do not overlap.
- `thumbnails.ts` loads previews three at a time, newest request first
  (rows scrolled into view win), and keeps the last 400. In the desktop
  app the `thumbnail` command (`thumbnails.rs`) decodes pictures with the
  image library and takes a video frame with FFmpeg when it is installed,
  scales to 256 pixels and caches PNGs on disk by path, size and change
  time. What it cannot read (SVG, AVIF, videos without FFmpeg) is drawn
  in the webview instead, which the browser preview always does.

**Consequences.**
- Large folders of pictures show at once after the first visit.
- The disk cache is never trimmed; it holds small PNGs only, in the
  app's cache folder.

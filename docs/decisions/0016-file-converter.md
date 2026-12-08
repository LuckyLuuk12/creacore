# 0016: File converter with a graph of formats

**Context.** Users want to convert any file to any other format, like the
p2r3 "convert" site, which chains converters through a graph. Renaming a
file to another extension should convert it as well.

**Decision.**
- Formats are nodes in a graph (`convert/formats.rs`: images, audio,
  video, documents, spreadsheets, presentations and data). Each handler
  adds edges with a cost (`convert/handlers.rs`). The converter finds the
  cheapest route with Dijkstra's algorithm; ties go to fewer steps. As in
  p2r3/convert, writing a lossy format (JPEG, GIF, compressed audio and
  video, plain text from a richer format) costs extra, so a lossless chain
  wins when there is one.
- Built-in handlers need nothing installed: images through the `image`
  crate, data files (JSON, YAML, TOML, CSV) through serde, Markdown or
  plain text to HTML, HTML and data files to text, SVG to PNG through
  resvg, any picture to an SVG that embeds it, and pictures or text to PDF
  through a small PDF writer (`convert/pdf.rs`: one image per page, or
  wrapped Courier text on A4). So Markdown, HTML and SVG reach PDF without
  extra programs. External handlers are used when they are on the PATH:
  ffmpeg, ImageMagick, pandoc and LibreOffice (also looked up in its
  standard install folder). FFmpeg also turns a still image into a five
  second video and a video into its first frame, and reports "the video
  has no audio track" instead of its generic error.
- Coverage comes mostly from the external tools, which read and write far
  more than the built-in handlers: ImageMagick adds HEIC, AVIF, PSD, JPEG
  XL, JPEG 2000, DDS, EXR, HDR, GIMP and camera RAW files (and PDF, EPS and
  Illustrator pages when Ghostscript is installed); FFmpeg covers about 12
  audio and 11 video containers; Pandoc adds Org, MediaWiki, AsciiDoc,
  Textile, Typst, notebooks, FictionBook and PowerPoint output; LibreOffice
  exports documents to HTML and EPUB too. Embedding p2r3/convert instead
  was considered: it is a browser app without an API, so CreaCore could
  not call it, and the native tools are faster and cover more.
- Programs are looked up on the PATH as this process has it, the PATH as
  stored in the registry now (so a tool installed while the app runs is
  found), winget's links folder and the tools' install folders. Results
  are cached; the Conversion Tools editor shows what was found and
  refreshes on request.
- The Conversion Tools editor installs a missing tool, or all of them,
  with winget on Windows. Each install runs in its own console window so
  the user sees it and can answer the installer; the list refreshes when it
  ends. Ghostscript is not on winget, so its button opens the download
  page. Elsewhere the editor copies the Homebrew or apt command.
- Without Ghostscript, LibreOffice renders the first page of a PDF to PNG,
  so PDF pages still reach every image format.
- Each step runs in a temporary folder; only the final file is copied to
  the target, so a failed chain leaves nothing behind.
- The `converter` module adds "Convert To…" to the explorer and editor tab
  menus. It lists reachable formats with the tools each route uses and
  writes the result next to the source, adding " (2)" when the name is
  taken.
- A rename participant converts when a rename changes the extension to a
  different known format (`converter.convertOnRename`, on by default). The
  original goes to the trash unless `converter.keepOriginal` is on. When no
  route exists or the conversion fails, the user is warned with the reason
  and asked whether to rename without converting. Renames between unknown
  extensions (such as `.ts` to `.js`) are plain renames.

**Consequences.**
- What converts depends on the tools installed; the quick pick only offers
  reachable formats.
- Conversion runs in Rust off the main thread with a progress notification,
  but it cannot be cancelled yet.
- The browser preview has no converter.

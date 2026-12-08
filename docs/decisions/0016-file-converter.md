# 0016: File converter with a graph of formats

**Context.** Users want to convert any file to any other format, like the
p2r3 "convert" site, which chains converters through a graph. Renaming a
file to another extension should convert it as well.

**Decision.**
- Formats are nodes in a graph (`convert/formats.rs`: images, audio,
  video, documents, spreadsheets, presentations and data). Each handler
  adds edges with a cost (`convert/handlers.rs`). The converter finds the
  cheapest route with Dijkstra's algorithm; ties go to fewer steps.
- Built-in handlers need nothing installed: images through the `image`
  crate, data files (JSON, YAML, TOML, CSV) through serde, and Markdown or
  plain text to HTML. External handlers are used when they are on the PATH:
  ffmpeg, ImageMagick, pandoc and LibreOffice (also looked up in its
  standard install folder). Programs are detected once and cached; the
  Conversion Tools editor shows what was found and refreshes on request.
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

# 0059: Viewers and editors for more kinds of files

**Context.** Many files only opened as text, or not at all.

**Decision.** Each kind is a module of its own. None has a button in the
toolbar: the file brings its editor, and the editor its own buttons. Modules
for special files are off until one is opened (ADR 0055).

- **The text document stays the source** for vector drawings (SVG), diagrams
  and data trees (JSON, YAML, TOML), as for boards (ADR 0047). An editor makes
  small changes in the text (`text-files/edits.ts`), so comments, layout and
  undo stay, and the source can stand beside it (`SplitEditor.svelte`).
- **Large files are read in parts:** the hex editor and the log viewer never
  hold a whole file.
- **Pages from others** (books, messages) show in `CleanPage.svelte`: no
  scripts, own styles only, nothing from the internet unless asked.
- **draw.io and Excalidraw** files are shown, not edited. A copy can go to the
  vector editor. (Changed by ADR 0062: they are edited in place.)
- **Archives** other than zip (`tar`, `7z`, `rar` and packed ones) are read
  only. They are unpacked once into one plain tar in the cache folder. Gzip is
  unpacked by CreaCore, 7z and rar by the system's `bsdtar` (0065 says why).
- **HEIC and JPEG XL** are decoded by the system (Windows' imaging, or
  ImageMagick), as HEIC is covered by patents. Raw photos show the picture
  that the camera put in them.

**Consequences.** What the system cannot decode shows a message that says what
is missing. `tar` and `flate2` are direct dependencies.

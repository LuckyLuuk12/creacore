# 0049: Smaller modules built on files in open formats

**Context.** `docs/plans/feature-ideas.md` lists tools people now leave
CreaCore for. Each had to be a plugin that can be off, and none may lock
work into CreaCore.

**Decision.** Each is a module of its own that reads and writes a format
other programs know, or a small readable file in the folder itself. None
keeps a hidden database:

| Module | Stores its work in |
| --- | --- |
| Tables | CSV and TSV; rows that were not changed are written back exactly |
| Notes, Tasks | The Markdown notes. A task is its `- [ ]` line |
| Snippets | VS Code's snippet format, also from a project's `.vscode` |
| API Client | `.http` files. Desktop only: browsers block most requests |
| Resource Pack | The pack itself |
| Project Scripts | `package.json`, Cargo, Make and others; desktop only |
| 3D Viewer, Icons and Fonts | Nothing, or exported files |
| Recorder | Media files, written while recording |
| Media Library | Ratings and tags in `.creacore/media.json` inside the folder, so they move along with it |
| Automations | `.automation`, a small JSON file with the steps |

- Everything that changes many files (File Tools, Automations) shows the
  results first. Automations keep the originals unless asked to replace
  them; where there is no trash (web, phones) the question says they are
  deleted for good.
- The API client sends only what the user wrote: no cookies are kept and no
  account is used (`src-tauri/src/http_client.rs`).
- Project scripts run only when pressed, in the visible terminal.
- In the image editor, text recognition (Tesseract) ships with the app.
  Enlarging (Swin2SR) downloads its model on first use, after asking. On the
  processor it takes about 18 minutes per million pixels, so it says so first.
  Photoshop files open with their layers, without blend modes and effects.

**Consequences.** A Resource Pack check does not know the game's own files:
a missing file under `minecraft` is counted, not reported as wrong.

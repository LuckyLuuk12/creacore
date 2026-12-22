# Feature ideas

Status: everything under "Build first", "New modules" and "Additions" is
built (ADRs 0043 and 0045 to 0050). Two differ from the text here: Tables has
SQLite only since ADR 0056, and Automations are steps to choose, not recorded commands. "Larger
directions" still has to be decided.

A new idea that gets picked moves to its own plan in this folder, and to a
decision record when it is built.

What to prefer, in this order:

1. Ideas that connect modules we have. That is what separate apps cannot do.
2. Ideas that reuse something already built (thumbnails, transformers.js,
   the video timeline, Device Sync).
3. Open file formats, so work never gets stuck in CreaCore.

Size: S is a small module or an addition to one, M a module like Documents
or Source Control, L one like the video or Blockbench editor. "Web" says
whether it can work in the web version.

## Build first

| Idea | Why | Size | Web | Plan |
| --- | --- | --- | --- | --- |
| Find in Files | The largest gap for code and notes: only file names can be searched today | S to M | Yes | [find-in-files.md](find-in-files.md) |
| Captions | Speech to text on this device, straight onto the video timeline | M | Yes | [captions.md](captions.md) |
| Boards | An infinite canvas for notes, pictures, video and models together | L | Yes | [boards.md](boards.md) |

## New modules

| Idea | What it does | Size | Web |
| --- | --- | --- | --- |
| Recorder | Record the screen, a window, the webcam or the microphone; the recording opens as a video edit. Also screenshots into the image editor | M | Yes, not on phones for the screen |
| Tables | CSV and TSV as a real grid: sort, filter, edit, simple charts. SQLite files too | M | Yes |
| Local History | Keeps earlier versions of every file saved in CreaCore, compares them and puts them back. Works without git | M | Yes |
| 3D Viewer | View glTF, GLB, OBJ and STL. three.js is already here for Blockbench. View first, no modelling | S | Yes |
| Media Library | All pictures, video and sound of a folder as a wall: tags, ratings, colours, duplicates | M | Yes |
| Tasks | Collects the `- [ ]` items of all notes in a list or board, with descriptions, links, tags, numbers and columns of your own. The Markdown stays the only storage | S to M | Yes |
| Resource Pack | Minecraft packs as a project: checks missing textures and models, edits `pack.mcmeta`, sounds and languages, exports a zip | M | Yes |
| Icons and Fonts | Export one picture as an icon set (ico, favicon, Android, macOS); preview and compare fonts | S | Yes |
| API Client | Send HTTP requests from `.http` files and read the answers | M | No, browsers block most of it |
| Automations | Record a chain of commands and run it on many files: resize, convert, rename | L | Partly |

## Additions to modules we have

- **Image editor**
  - Free-form and magic wand selection, next to the rectangle.
  - Upscaling on this device, with the same machinery as Remove Background.
  - Reading text from a picture (OCR), also for scanned PDFs.
  - Opening PSD files with their layers.
  - Saved colour palettes, shared with Blockbench and the theme editor.
- **Video editor**
  - Keyframes for position, size and opacity.
  - Transitions between clips and text animation (ADR 0040 lists all three
    as not done).
  - Relinking media that moved, and optional paths relative to the project
    (ADR 0029: moving media breaks the clips).
  - Proxies: small copies for smooth editing of large files.
  - Noise reduction and even loudness for speech.
- **Notes**
  - Backlinks panel, tags, and a graph of linked notes.
  - Daily note and note templates.
- **Source Control**
  - An editor for merge conflicts: ours, theirs and the result.
  - History of one file, and who changed each line.
- **Files**
  - Renaming many files by a pattern, with a preview.
  - Finding duplicate files, and what takes the most space.
- **Code**
  - User snippets.
  - Running the scripts of `package.json` and similar as buttons.
- **Device Sync**
  - "Send to device" for one file.
  - A shared clipboard, off by default.
  - Backing up phone photos to the computer.

## Larger directions, to decide separately

- **Assistant.** Optional, with the user's own key or a model on this
  computer. It would run CreaCore's commands, so the command registry is
  its tool list. Needs a permission design first: nothing is sent without
  the user seeing what, and anything that changes files asks.
- **Public plugin API.** Planned from the start (ADR 0006). Best after a few
  more modules, so that the API fits real needs. Third-party code needs a
  sandbox and permissions.
- **CreaCore project file.** One small file that ties a folder together:
  its boards, video edits, layout and settings. Boards may show whether it
  is needed.

## Not worth it for now

- **A full 3D modeller.** Blender is free and far ahead. View models and
  hand over instead.
- **Working on one file with several people at once.** It touches every
  editor's data model and needs a server or an always-on device.
- **Mail, calendar and chat.** They need accounts and constant network
  access, and have little to do with making things.
- **Editing Word and Excel files.** Keeping their layout intact is a
  product of its own. Viewing through LibreOffice stays.

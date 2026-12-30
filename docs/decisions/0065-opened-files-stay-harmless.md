# 0065: Opened files stay harmless

**Context.** CreaCore opens files from anywhere. 0051 made sure that Git and
FFmpeg start nothing by themselves. A second look at everything between a file
and the computer found places with one layer of protection where there should
be two, and some with none.

**Decision.**

- **The key to the backend is for the app's own page** (`guard.rs`,
  `ipc-main-page.js`). Tauri puts its scripts, with the key for calls, into
  every frame on Windows and Android. A sandboxed page was refused only
  because it has no address, and the converter's frame, which works on files
  of others, was not refused at all. The script is now a copy of Tauri's that
  stops in frames. A test fails when Tauri gets another version, so that the
  copy is compared.
- **Page previews** open no windows, which also keeps them from starting
  other programs through special links.
- **Other computers in the network** are contacted only after a question
  (Windows). A file can name a picture on `\\server\share`, and Windows signs
  in there by itself. Every backend call is checked in one place, for any
  argument that is such a path. A yes is remembered, a no until CreaCore
  closes. Links to such places are not followed to list a folder. Windows has
  many spellings for such a place (`\\.\GLOBALROOT\...`, `\\.\C:\..\UNC\...`),
  so of the paths that start with `\\?\` or `\\.\` only plain ones on a drive or
  volume count as local.
- **Git that only looks** (status, diffs, history, blame) does not fetch what is
  missing in a partial clone: the repository itself names the program for that.
  A diff then says that files are missing. Git knows this setting since 2.45.
- **Git that would read from another computer** is not started
  (`git/places.rs`). A repository can name files to read: more settings, its
  history, objects of another repository. CreaCore reads those files first and
  says which place is the problem. The computer the repository itself is on is
  fine, and so are remotes there, but Auto Fetch leaves such remotes alone.
- **Compressed tars** (gzip, bzip2, xz, zstd) are unpacked by CreaCore itself.
  `bsdtar` looks for itself what is in them, and also reads mtree: a list that
  takes in any file of this or another computer. It gets only 7z and rar.
- **Playlists dressed as videos** are refused before FFmpeg sees them, as they
  can name any other file.
- **An SVG that is converted** gets pictures from its own folder only. It can
  name any path, also on another computer.
- **ImageMagick** is told the format, so that a "png" is not read as one of
  its script formats.
- **LibreOffice** runs with a profile of our own: no macros, no active
  content, nothing loaded from elsewhere, whatever the person's own settings.
- **Pandoc** runs in its sandbox: a document could name any other file (`\input`,
  `.. include::`) and have it in the result. The sandbox also keeps out the
  pictures beside a document, so CreaCore puts those from the document's own
  folder in, and leaves the description of the others. Needs Pandoc 2.15.
- **Programs that convert** a document or picture are stopped after ten minutes.
- **Extensions with Node.js** start in a folder, and see files, only when the
  folder is trusted (`vscode.askTrust`, `vscode.trustedFolders`). Many load
  settings and code from the project. A message asks once per folder.
- **Open in Default App** asks before a file that runs by itself (`.exe`,
  `.lnk`, `.js`, `.hta` and so on).
- **The current folder** of CreaCore is its own. Windows starts it in the
  folder of the file that was opened, and programs it runs would look for
  others there first.

What was already right: the page of the app runs only its own scripts
(content security policy), all HTML from files is cleaned, unpacking never
leaves its folder, and the page previews see only their own folder.

**Consequences.** Someone with a folder on a network drive that has no letter
gets one question per computer. A flaw in a program that reads files (the web
view, FFmpeg, LibreOffice, the photo codecs of Windows) can still be abused by
a file made for it: those have to be kept up to date.

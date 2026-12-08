# 0021: Zip-based archives browse as read-only folders

**Context.** People want to look inside `.zip` and `.jar` files from the
explorer without extracting them.

**Decision.**
- `explorer.archivesAsFolders` lists the extensions of zip-based archives
  (default: zip, jar, war, ear, aar, apk, whl, nupkg, vsix). `fs_list_dir`
  reports such files as folders with `archive: true`.
- A path inside an archive is the archive's path followed by the entry
  path: `C:\work\lib.jar/com/example/Main.java`. Rust resolves it
  (`project::archive::split`): the nearest existing ancestor that is a
  file is the archive. Listing, `fs_stat`, `file_read_text`, `image_read`
  and `file_read_bytes` all go through this, so every viewer can open
  entries. Each call reads the archive's central directory again; no
  state is kept between calls.
- Archive contents are read-only. The explorer hides new, paste, cut,
  rename, duplicate and delete inside archives and refuses them from the
  keyboard with a message; the text editor opens entries read-only.
- Archives inside archives are not opened, and the watcher does not report
  changes inside archives.

**Consequences.**
- Very large archives are read again for every listing; this is fast for
  archives people browse by hand.
- Office files are zip files too, but are not in the default list; they
  open in the document viewer (ADR 0022).

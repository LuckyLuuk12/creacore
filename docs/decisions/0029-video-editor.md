# 0029: Video editor with a live preview, exported through FFmpeg

Status: Accepted, extended by 0040 (higher limits, picture placement, text).

**Context.** Video and audio files had no viewer, and users want basic
editing: tracks for picture and sound, cutting, trimming, moving, speed,
volume with fades, pictures over video, and exporting the result. The
editor should also be the player: a file that is not edited is simply
shown and played.

**Decision.**
- New module `video` (`src/lib/modules/video`). It is the default editor
  for video and audio files and for `.ccvideo` projects, and "Open With"
  offers it for pictures. Opening a file starts an edit holding that file
  (its picture on Video 1, its sound on Audio 1, linked), so an unedited
  file behaves as a player.
- The timeline is plain data with pure functions (`timeline.ts`, unit
  tested): assets, tracks and clips with `start`, `in`, `out`, `speed`,
  `volume` and volume points (`envelope`). Every edit returns a new
  project; undo walks through those snapshots (200 steps). Drags preview
  without a step and commit one step when released.
- Linked picture and sound move, trim, cut and delete together until
  unlinked. Snapping goes to clip edges, the playhead and 0.
- Volume: dragging a sound clip's yellow line changes its volume (0 to
  200%); double-clicking adds points (the first adds points at both ends
  too), which drag into fades. Speed keeps the pitch (`atempo`).
- Preview: one `<video>`, `<audio>` or `<img>` per clip, stacked by track,
  each kept at its clip's position in the source and seeked only when it
  drifts. Players stop at 100% volume, so louder settings are heard in the
  export only. Formats the webview cannot play still edit and export, with
  a note in the preview.
- Files reach the webview through a `media` URL scheme (`media.rs`) that
  streams byte ranges (so videos seek) and serves only files the app
  allowed (`media_allow`, called when a file joins an edit). The CSP allows
  it for `media-src`, `img-src` and `connect-src`.
- Export (`video.rs`): the flattened timeline becomes one FFmpeg filter
  graph. Pictures are trimmed, retimed, fitted into the frame with
  transparent bars and overlaid on black in track order; sound is trimmed,
  sped up, shaped by a volume expression, delayed and mixed. Rendering goes
  to a temporary file that replaces the target when done, so exporting
  over a source of the edit works and a failed export leaves nothing.
  Progress arrives as events; exports can be cancelled. Formats: MP4, WebM,
  MOV, MKV, GIF (no sound), MP3, WAV. Probing uses FFmpeg (all formats),
  falling back to the webview's players, which also find the length of
  files that do not state it.
- Save writes the project as `.ccvideo` JSON (absolute file paths); the
  first save of an edit asks where, and the tab becomes that project.
- Panels: Media (the edit's files; drag onto the timeline or double-click
  to place at the playhead) and Clip (speed, volume and points of the
  selection; frame size and rate of the edit). The toolbar, playback
  controls and Media panel use hideable groups (ADR 0009).
- Keys inside the editor: Space or K play, S cut at playhead, C cut tool,
  V select tool, Delete, Left and Right a frame (Shift a second), Home,
  End, plus and minus zoom; Ctrl+Z and Ctrl+Y undo and redo.

**Consequences.**
- Editing works without FFmpeg (preview only); exporting needs it, and the
  error points to the Converter's tool list to install it.
- Moving a project file keeps working; moving its media breaks the clips
  (paths are absolute). Not yet: waveforms and thumbnails on clips,
  transitions, titles, picture position and scale, proxies for formats the
  webview cannot play.

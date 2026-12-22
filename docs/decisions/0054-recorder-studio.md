# 0054: The recorder is a studio

**Context.** The recorder was a small side panel: nothing to see before
recording, no loudness, one picture at a time.

**Decision.** It is an editor tab with a preview, scenes, sources, an audio
mixer and controls.

- **Scenes** (`scenes.ts`) are plain data: which sources, where, in which
  order. They are saved; live streams are not. Nothing turns on by itself:
  a camera, microphone or screen starts after a click, and stops when the
  studio closes and is not recording.
- **One picture.** All sources are drawn on one canvas, which is both the
  preview and the recording. A worker gives the pace, since timers of a
  window that is not in view are slowed down. Frames are read from the
  tracks directly where the web view allows it, for the same reason.
- **Sound.** Every source has a volume, mute and a peak meter from -60 to
  0 dB. They are mixed to one track, or saved as files of their own. A camera
  can be saved as a video of its own next to the recording.
- Several files of one recording count from the same moment and open
  together in the video editor.

**Limits.** The list of screens and windows is the system's own picker. Web
views do not tell a page which windows there are, so the studio shows them
only once chosen. Native capture could change that on the desktop, for each
system apart. Streaming to a service is not part of it.

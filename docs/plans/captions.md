# Plan: Captions from speech

Status: built ([ADR 0048](../decisions/0048-captions-and-movement.md)), and tried
with Whisper base on a graphics card: 15 seconds of sound took about 3 seconds.
The web version does the same in Chrome and Edge. On the processor, about
8 seconds. Not measured: phones
and the Accurate model.
Cutting the video by its words is built too, without a model that times each
word: inside a caption the time is shared by the length of the text.

## Goal

Turn the speech in a video or sound file into captions: automatic, on this
device, corrected like text, and exported with the video or as a file.

## Design

**Recognizing speech**
- A Whisper model through transformers.js in a worker, as Remove Background
  does (ADR 0039): downloaded on first use after asking, with progress, then
  kept for offline use. Sound never leaves the device.
- Two choices, "Fast" and "Accurate", with their download size shown. Which
  models these are follows from measuring them.
- The language is detected, or chosen by the user.
- Sound comes from FFmpeg as 16 kHz mono; on the web from mediabunny, which
  the web export already uses.
- Long files go in overlapping pieces. Captions appear as they are ready,
  and stopping keeps what is done.
- Silence is skipped first, because Whisper invents text in silence.

**In the video editor**
- A caption track: clips with text, a start and an end, in the project's
  existing undo history. `.ccvideo` files without one keep working.
- Times are stored against the source file, so captions follow when a clip
  is moved, cut or sped up.
- Panel "Captions": the text as a list. Click a line to go there, edit it,
  split or merge lines. The current line is marked during playback.
- One style for the whole track (font, size, colour, background, position),
  drawn by the text code of ADR 0040.

**Import and export**
- SRT and VTT, both ways.
- Burned into the picture on export, or as a separate file next to the video.
- "Copy as Text", and "Save as Note" which writes Markdown with timestamps.

## Order of work

1. Caption track, panel, SRT and VTT. Useful without any model.
2. Speech recognition.
3. Cut the video by its words, and shorten pauses.

## Tests

- SRT and VTT reading and writing, including broken files.
- Caption times after moving, cutting and changing speed.
- Joining overlapping pieces without lost or doubled words.

## Open questions

- Speed without WebGPU, mostly on phones: measure before promising it there.
- Check the licence of each model. It must allow the way CreaCore is
  distributed.

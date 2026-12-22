# 0053: Sound has its own editor layout

**Context.** Sound files opened in the video editor with an empty black
picture and options that only make sense for video.

**Decision.** An edit without video tracks is a sound edit (`isSoundEdit`).
It keeps the timeline, model and undo of ADR 0029, starts with one audio
track, and shows views of the sound where the picture was.

- **Views.** Waveform, notes, spectrogram, loudness and live. Several can be
  shown at once. Each is a setting, as is the whole layout.
- **Hearing notes.** Single notes are found with YIN, chords from the energy
  per pitch class with a small Viterbi search, the key with Krumhansl's
  profiles. It runs in a worker (`video/audio/worker.ts`), needs no model
  and sends nothing anywhere.
- **Tuning.** Dragging a note or chord stores a shift in cents for a part
  of the clip (`Clip.tune`). The file itself never changes. A phase vocoder
  makes a tuned copy for playing, and the same copy goes to the export, so
  what is heard is what is exported.
- **Loudness** is measured as in ITU-R BS.1770, and can be matched to a
  target.

**Limits.** Notes inside a chord cannot be moved apart from each other; a
chord moves as a whole. Sound longer than an hour is not analysed.

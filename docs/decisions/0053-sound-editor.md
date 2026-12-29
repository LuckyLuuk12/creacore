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
- **Showing notes.** By default as a curve (`video/audio/curve.ts`): one line
  of pitch over time, folded into one octave from A to G sharp, so that each
  note has one row. The other scale is hertz, with the pitch at its real
  height. Where YIN finds no single voice, the line follows the pitch that
  stands out (`lineThrough`: spectrum peaks vote for the notes they can be an
  overtone of, then the row with the fewest leaps), and is drawn fainter: it
  is a guess. Only the clear parts are notes that can be dragged. The cloud,
  the first version of this view, shows every note as a block at its own
  height over the spectrum. Both choices are settings (`audio.notesView`,
  `audio.notesScale`).
- **Tuning.** Dragging a note or chord stores a shift in cents for a part
  of the clip (`Clip.tune`). The file itself never changes. A phase vocoder
  makes a tuned copy for playing, and the same copy goes to the export, so
  what is heard is what is exported.
- **Loudness** is measured as in ITU-R BS.1770, and can be matched to a
  target.

**Limits.** Notes inside a chord cannot be moved apart from each other; a
chord moves as a whole. Sound longer than an hour is not analysed.

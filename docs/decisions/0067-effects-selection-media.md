# 0067: One set of effects, selecting by object, and media of a whole disk

**Context.** Filters differed between the video preview, the exports and the
image editor. Selecting an object by hand was slow. The media library listed
every file of a folder before it showed anything, so a whole disk did not
work. Undoing every change left a file marked as unsaved.

**Decision.**

- **Colors are one matrix** (`core/color/tone.ts`). The looks and sliders
  make it, and the preview (SVG filter), the browser export, FFmpeg and the
  image editor all use the same numbers.
- **Transparent color** for video compares color without brightness, so
  shadows on a green screen disappear too.
- **Magic Select** separates an object from its surroundings by color groups
  and a minimum cut, in a worker. It needs no model and no download. Select
  Subject uses the background removal model, which is fetched on first use.
- **Adjustments are shown on the layer itself** and become one undo step.
  Anything else that changes the picture applies them first.
- **Media is searched nearest folders first**, by the backend, for media
  types only, and arrives in batches. Only the rows in view exist as
  elements. Folders of the system are left out unless a setting says so.
- **A text file is unsaved when its text differs** from what is on disk, not
  when something was typed.
- **While typing on a phone** the bars at the bottom make room for the
  keyboard, and the editor has a row of buttons for selecting.

**Consequences.**

- Following a moving object through a video is not possible; that needs a
  model.
- The search stops at a limit (200,000 files, a setting).

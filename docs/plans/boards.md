# Plan: Boards

Status: built ([ADR 0047](../decisions/0047-boards.md)). Touch differs from the plan:
a tap selects, dragging a selected card moves it, a long press opens the menu.

## Goal

An infinite canvas where notes, pictures, video, models and links sit next
to each other: a mood board, a storyboard, a plan. `app_design.md` asks for
work that can reference notes, images, 3D models and video footage in one
place; this is that place.

## File format

- [JSON Canvas](https://jsoncanvas.org) (`.canvas`), the open format of
  Obsidian. Boards from a vault open here, and ours open there.
- It has text, file, link and group cards, and lines between cards.
- Fields we do not know are kept when saving.
- File cards store paths relative to the open folder, as Obsidian does.

## Design

**Canvas**
- Cards are HTML elements in one layer that is moved and scaled. Notes, text
  editing and video then work without redrawing them ourselves. Lines are
  SVG.
- Only cards in view exist in the page. Zoomed out, cards show a thumbnail
  or a plain block.
- The board is plain data with pure functions, and undo keeps snapshots, as
  the video timeline does.

**Cards**
- Text: Markdown, drawn by the notes module.
- Files: modules add a card for their file types through a new registry, so
  the board knows no editor. Any other file shows its icon and name.
  - Picture: the picture. Video: a poster frame that plays on click. Model:
    a still image that turns on click. Note: its text.
- Double-click opens the file in its own editor. The card updates when the
  file is saved.
- Links show their address and open in the browser. Fetching a page's title
  or picture would contact that site, so that is off unless turned on.

**Working on it**
- Drop or paste files, pictures and text. Pasted pictures are saved next to
  the board.
- Drag from a card's edge to draw a line. Align, distribute, group, colour.
- Touch: one finger moves the board, two zoom, a long press picks up a card.

**With other modules**
- "Add to Board" in the Explorer and on editor tabs.
- "Create Video Edit" from selected pictures and videos, in reading order: a
  storyboard becomes a first cut.
- Export the board or a selection as a picture.

## Order of work

1. Open, move, edit and save `.canvas` with text, picture and note cards.
2. Video and model cards, the registry, and "Add to Board".
3. Export and "Create Video Edit".

## Tests

- Files from Obsidian come back unchanged when opened and saved.
- Which cards are in view, snapping, and line positions as pure functions.
- A board of 1,000 cards stays smooth.

## Open questions

- Freehand drawing: JSON Canvas has no such card. Proposed: draw in the
  image editor and place the picture, so files stay compatible.

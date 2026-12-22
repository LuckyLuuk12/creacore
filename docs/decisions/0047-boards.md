# 0047: Boards in the JSON Canvas format

**Context.** `app_design.md` asks for work that puts notes, pictures, models
and video next to each other.

**Decision.**
- Boards are `.canvas` files in [JSON Canvas](https://jsoncanvas.org), the
  open format of Obsidian. Fields and card types we do not know are kept.
- The document is the file's text (`text-files`), so saving, searching and
  Local History work without extra code. The board is plain data with pure
  functions (`boards/canvas.ts`).
- Cards are HTML elements in one layer that is moved and scaled; lines are
  SVG. Text, video and notes then work as they do elsewhere.
- Link cards show their address and do not contact the site.

**Consequences.** No freehand drawing: the format has no such card. On touch
screens a tap selects, dragging a selected card moves it, dragging anywhere
else moves the board, and a long press opens the menu.

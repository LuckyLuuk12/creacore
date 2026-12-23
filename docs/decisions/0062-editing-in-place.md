# 0062: Diagrams and structures are changed in their own file

**Context.** Diagrams of draw.io and Excalidraw could only be looked at, and
edited as a copy. Structures of Minecraft could only be changed value by value
in the tree. This replaces the point about diagrams in ADR 0059.

**Decision.**

- **One editor for both kinds of diagrams** (`DrawingStage.svelte`). It only
  knows the `Diagram` interface (`diagrams/edit.ts`); `drawio-edit.ts` and
  `excalidraw-edit.ts` each change their own kind. We embed neither program:
  they are large, and draw.io's comes as a page of its own.
- **What we do not know stays.** draw.io files are read with
  `parseKept`/`writeKept` (`core/xml/xml.ts`), which write back every element
  that did not change letter by letter. A packed page is only unpacked in the
  file once it changes. Excalidraw's elements keep their other fields.
- **A drag works on a clone.** Each step makes a new clone from the diagram as
  it was, so nothing adds up, and Escape only drops the clone. The text
  changes once, at the end, so a drag is one step to undo.
- **Lines follow their shapes** in Excalidraw files by our own sums, as that
  program only does so for shapes that are moved in it.
- **Replacing blocks** (`nbt/replace.ts`) gives a step with its own undo. The
  list of blocks in the file changes, not each block. A new block keeps how
  the old one stood only when both are of one family (stairs, logs, doors);
  otherwise what was in it (chests, signs) goes too. Files from before
  Minecraft 1.13 have numbers for blocks and cannot do this.
- **Structures as 3D files** (`nbt/export3d.ts`): glTF with textures; OBJ, PLY
  and STL cannot hold these, so they get the average colour of each side, or
  none.
- **Names are checked against the game's own lists** (`datapacks/check.ts`).
  Names of mods and what a version does not list are never called wrong.
- **Suggestions in notebooks come from the running kernel**, and only while it
  is idle. They never start one (ADR 0051).

**Consequences.** Labels of draw.io with several looks inside become plain
when their text changes. Shapes of draw.io's extra libraries can be moved and
connected, but show as a rectangle.

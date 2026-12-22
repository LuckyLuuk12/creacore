# 0057: Tasks with descriptions, links, numbers and columns

**Context.** The board knew three columns and one line of text per task. A
move showed only after the notes were read again, and the browser's own date
field and dropdown behaved differently on each system.

**Decision.** The notes stay the only storage. All there is to a task is
Markdown that reads well elsewhere:

```markdown
- [/] Fix the date field #bug 🆔 12 ⏫ 📅 2026-12-31
  A description, with [[links]] and `code`.

  - [x] a step
  - [ ] another one
```

- **Description:** the lines indented under the task. Tasks in it are its
  steps. They get a card of their own only with a date or number, or when
  `tasks.subtasks` is on.
- **Links:** `[[file]]` anywhere in the task, for notes and other files.
- **Number:** `🆔 12`, the notation of Obsidian's Tasks plugin, shown as
  `#12`. New tasks and tasks changed on the board get the next one
  (`tasks.numbers`); opening a folder never writes to notes. Devices that
  add tasks at the same time can give out the same number.
- **Columns:** each stands for the character between the brackets. The first
  board has To Do (space), Doing (`/`), Reviewing (`r`) and Done (`x`).
  Columns are a setting, `tasks.columns`, for all folders.
- **At once:** a change is made in the index first and written after it, one
  at a time per note. The line is looked up again before writing; when it is
  no longer there the note is read again and nothing is written.
- **Dragging** moves a copy of the card with a transform, once per frame, and
  uses pointer events, so it works by touch (hold a card) as well.

**Consequences.** `Select`, `DatePicker` and `TimeField` replaced all native
dropdowns and date fields in the app.

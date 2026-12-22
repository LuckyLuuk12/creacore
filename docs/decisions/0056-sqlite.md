# 0056: SQLite files as tables

**Context.** Tables (ADR 0049) showed CSV and TSV only.

**Decision.** SQLite files open in the same grid, with a box for SQL. The
database runs as WebAssembly in a worker, on every system and on the web, so
a slow query can be stopped and does not freeze the app.

- The file is read into memory, changed there, and written as a whole on
  save. Undo rests on savepoints.
- A file with a write-ahead log next to it, or one another program is
  writing to, is only shown: writing it could lose that program's changes.
- Statements that reach other files, such as `ATTACH`, are refused.

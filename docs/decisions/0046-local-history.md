# 0046: Local History

**Context.** Undo ends when a file is closed for good, and git only knows
what was committed. A file saved with a mistake was gone.

**Decision.**
- The Local History module keeps the earlier version of each file CreaCore
  writes, at most 30 days and 50 versions a file (a setting), and no files
  over 25 MB (a setting). It uses the storage of the undo histories
  (ADR 0023), which already deletes what is a month old.
- The panel lists the versions of the file in front. One opens as a
  read-only comparison and can be put back, which is itself a change that
  can be undone.

**Consequences.** Changes made by other programs are not kept. The versions
live in CreaCore's own data and not in the project folder.

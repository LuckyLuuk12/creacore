# 0068: Looking through whole disks, and saying so in Output

## Context

Opening `C:\` started a new scan of the disk 1.5 seconds after every change
and threw away the one before. On a disk something always changes, partly
because CreaCore keeps its own files there. The scans took every worker
thread, so that opening another folder waited forever, and nothing said so.

## Decision

- **`Rescan`** (`core/events/rescan.ts`) repeats work whose length depends on
  the folder. It never runs twice at once, finishes what it started and rests
  in proportion to how long it took. Use it in place of a timer around
  `listFiles`.
- **Listing files** stops when the folder is closed. At most six walks run at
  a time; others wait, without a thread. The nearest folders come first.
- **The watcher** leaves out CreaCore's own data, unless that is what is open.
- **Calls to the native side** go through `core/platform/backend.ts`. Those
  that fail, or take longer than `output.slowAfter`, show in Output, with the
  path but no other arguments. Notifications about problems, the console and
  the native log show there as well.

## Consequences

`@tauri-apps/api/core` is imported in `backend.ts` only. A caller that catches
an error to go on without the answer does not have to log it.

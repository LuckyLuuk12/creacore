# 0072: The first start

Status: Accepted

## Context

Many plugins are off until they are wanted, so somebody new does not see what
CreaCore can do for them. They also start in a language and theme they did not
pick. Apart from that, starting CreaCore again did nothing useful when its main
window was closed and another window was still open.

## Decision

- A screen over the app, in three steps: language and theme; what the person
  works with (nine uses, `modules/welcome/uses.ts`); and the plugins for that,
  each to leave out, with a place to begin. It only turns plugins on, never
  off. It uses the colours of the theme, so a picked theme shows at once.
- It comes for new people: there is no saved session and no `first-start`
  state. Skipping or finishing ends it; closing the app does not. Whoever used
  CreaCore before does not get it. "Set Up CreaCore" in the Help menu opens it.
- Opened with a file, or from "Try it" in the tutorial, CreaCore does that
  first. The screen waits for the next start.
- "Suggest from my files" (computers only) counts files in Desktop and
  Documents by extension, and a few telling names such as `pack.mcmeta`
  (`project/scan.rs`). It runs only after a click, as these are private folders
  and macOS asks for permission. No file is opened, and only the counts reach
  the page. It goes level by level and stops after 4 seconds or 200,000 files,
  and leaves out hidden folders and those that programs fill (`node_modules`).
- Five everyday files, or one telling one, suggest a use.

## A second launch

- The second start hands its files to the running one, in `LaunchPaths`. The
  main window is told, and takes them once it is ready. Before, files that came
  while it was still loading were lost.
- Is there no main window any more, it is built again from the configuration,
  with the folder and files it had (`launched_again` in `commands/app.rs`).
  This happens on another thread: on Windows, building a window waits for the
  main one.

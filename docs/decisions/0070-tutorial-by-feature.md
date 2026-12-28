# 0070: A tutorial by feature, with previews to play with

Status: Accepted

## Context

The tutorial had eight general steps and no pictures, while most features are
plugins that nobody finds by accident. Buttons said what they are called, not
what they are for.

## Decision

- One topic for each feature in `src/lib/site/topics.ts`, each with its own
  address (`/site/tutorial#git`).
- Every topic has a preview that reacts to clicks, typing and dragging. The
  previews are small drawings in Svelte (`src/lib/site/previews`), not
  screenshots: they stay sharp, need no downloads and do not show an old
  version of the window. They touch no files and do not use the app.
- Right-clicking a button offers "Show in Tutorial"
  (`workbench.tutorialInMenus` turns this off). The app loads only the list of
  names (`topic-of-button.ts`) at the start; the texts and previews load with
  the tutorial.
- A topic can turn its plugin on, but only when the person presses the button.
- `topics.test.ts` fails when a plugin or a button that can be hidden has no
  topic, when a topic names a command that does not exist, or when it has no
  preview.

## Consequences

A new plugin needs a topic and a preview. A preview shows the idea of a
feature, so it can differ from the real window in detail.

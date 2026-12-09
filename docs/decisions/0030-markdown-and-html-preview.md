# 0030: Markdown notes like Obsidian, with Meta Bind, and live HTML previews

**Context.** Markdown and HTML files opened as plain code. Users keep
notes in Obsidian vaults and want to read them in CreaCore as Obsidian
shows them: callouts, `[[links]]`, embeds, tasks, math, diagrams and
front matter, plus the inputs of the Meta Bind plugin, which change a
note's properties. HTML pages should show as a page while they are typed.

**Decision.**
- New module `markdown` (`src/lib/modules/markdown`), depending on
  `text-files`. It is the default editor for `.md` (`markdown.editor`)
  and `.html` (`markdown.html`) files. Both reuse the code editor's
  document, model, session and commands (`textDocument`, `textSession`,
  `CODE_EDITOR_TYPES`), so saving, Save As, search and go to line work as
  in the code editor. Each tab has three modes: Source, Source and
  Preview (split, the preview follows the source's scroll position) and
  Preview. Settings choose the mode files open in.
- Rendering (`render.ts`, unit tested) uses markdown-it with footnotes
  plus its own rules: front matter, callouts (foldable with `+`/`-`),
  `[[wikilinks]]`, `![[embeds]]` (pictures with sizes, notes and
  sections, audio, video), `==highlights==`, `#tags`, `%%comments%%`,
  task lists, `$math$` and `$$math$$` (KaTeX), Mermaid, block ids and
  heading anchors. Every block carries its source line for scroll sync
  and task toggles.
- The preview cleans the HTML with DOMPurify, then fills in what the
  HTML only marks: pictures (local files through the `media` scheme),
  code colours (the code editor's highlighter), Mermaid (loaded only when
  a note has a diagram) and note embeds (three levels deep). Links open
  notes by name anywhere in the open folder, the shortest path winning,
  as in Obsidian (`vault.ts`); web links open in the browser. Only the
  body re-renders when the text changes; when only the front matter
  changed, the page stays, so an input keeps its focus.
- Meta Bind (`meta-bind.ts`, unit tested): inline `INPUT[...]`, `VIEW[...]`
  and `BUTTON[...]`, and `meta-bind`, `meta-bind-button` blocks. Inputs:
  toggle, slider, text, text area, number, date, time, date and time,
  inline select, select, multi select, suggester, list, inline list,
  progress bar and editor. Views: math (a small evaluator, no code is
  run), text (optionally as markdown), link and image. Buttons run
  `updateMetadata` (with `evaluate`), `open` and `sleep`; other actions
  say they need Obsidian. Bind targets: this note's properties, another
  note's (`Note#key`), `memory^` and `globalMemory^`. Writes change the
  YAML in place with the `yaml` library, keeping comments, order and
  style, and save the note (a setting, on by default, as in Obsidian).
- HTML pages show in a sandboxed frame without `allow-same-origin`. In
  the desktop app the `preview` URL scheme (`preview.rs`) serves the
  editor's unsaved text as the page and the files of its folder, so
  relative styles and scripts load; nothing outside that folder is
  served (checked after resolving links). The browser preview uses
  `srcdoc`. The CSP allows the `preview` origin in `frame-src` and
  `https:` pictures in notes.

**Consequences.**
- Obsidian notes read and work in CreaCore without Obsidian. Plugins
  other than Meta Bind (Dataview, Templater) show their blocks as code;
  Meta Bind's JavaScript views and templates are not supported.
- Scripts in notes never run; scripts in HTML pages run only inside the
  sandboxed frame.
- The vault file list is read once per folder and dropped when files
  change, so links stay fast in large vaults.

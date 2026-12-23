# 0061: Only what the window needs loads at the start

**Context.** With 54 modules the start grew to 2.2 MB of scripts in about a
hundred files, and the styles of every editor. Most of the time went to
asking for so many files.

**Decision.**

- **Modules that are off by default bring only a description** (`about.ts`).
  Its `load` gets the rest (`index.ts`) once the module is on. The module host
  loads those that are on side by side, then registers them in order.
- **CodeMirror loads with the first code editor.** What other modules need
  before that (providers, problems, positions) is in
  `text-files/code/features.svelte.ts`, which may not import it.
- **The tables of file icons load beside the start**, not before it. Files
  show an empty place until they are there.
- **The start is two files,** one of packages and one of our own code
  (`startFiles()` in `vite.config.ts`). Everything else stays split.
- **`index.html` names only the styles of those two.** SvelteKit lists the
  styles of all editors there; Vite loads them with each editor anyway.

`app/startup.test.ts` follows the imports from the first component and fails
when something heavy is among them.

**Consequences.** From opening the page to a usable window went from about
410 to 140 ms (production build, local server, one computer). Modules that are
on by default still load when the person turned them off. After an update the
web version gets its own code as one file again; the packages stay cached
until one of them changes.

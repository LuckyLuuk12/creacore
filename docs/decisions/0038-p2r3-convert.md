# 0038: Converting with p2r3/convert

**Context.** The converter (0016) used a graph of our own handlers plus
installed programs. p2r3/convert ("Convert to it!") does the same in the
browser with far more formats (about 750, through about 90 tools compiled
to WebAssembly: ImageMagick, pandoc, mediabunny, pdf.js, MuPDF, 7-Zip,
three.js and many format-specific ones). We want to use it directly rather
than keep reimplementing conversions. The app is for private use, so its
GPL license is no concern.

**Decision.**
- `scripts/build-convert.ts` checks out p2r3/convert at a pinned commit in
  `~/.cache/creacore/p2r3-convert` (outside the project, or its Vite build
  also reads CreaCore's `tsconfig.json`, which needs `svelte-kit sync`
  first), builds it with its own tooling (its prebuilt tools,
  without the optional clang, as its desktop build does), generates its
  format cache with puppeteer and a local Chrome or Edge, and copies the
  result to `src-tauri/resources/convert` (git ignored). It adds one file,
  `creacore-bridge.js`, and drops the service worker it uses to get
  cross-origin isolation. `bun run build` always runs it; `bun run dev`
  runs it and continues without it when it fails. Raising `COMMIT` updates
  the converter.
- The build is not part of the SvelteKit output (Tauri would compress
  about 230 MB into the binary). It ships as a bundle resource and the app
  serves it through the `p2r3` URL scheme (`p2r3.rs`); the dev server serves
  it under `/__p2r3/`, so conversion also works in the browser preview.
- The converter loads it on first use in a hidden frame. The bridge answers
  `postMessage` requests with p2r3/convert's own functions: its format list
  (`handlerDefs`), reachable targets (`traversionGraph.getFormatCosts`) and
  `tryConvertByTraversing`, which searches routes, falls back to the next
  route when a step fails, and can be cancelled. File bytes are transferred,
  not copied. None of its conversion code is copied into CreaCore.
- "Convert To..." lists every format p2r3/convert can reach, grouped by
  category. Tools that write several files (PDF pages to PNG) get a folder
  named after the target. Renaming to another extension converts through it
  too; a text file under a binary format's extension (TypeScript `.ts`,
  which p2r3/convert knows as MPEG-TS video) is still a plain rename.
- The native converter from 0016 stays as the fallback, behind the setting
  "Use Installed Programs" (on by default): for formats p2r3/convert does
  not know and when its route fails. That matters most for video: its
  FFmpeg needs cross-origin isolation, which an embedded frame cannot get
  without isolating all of CreaCore.

**Consequences.**
- The installer grows by about 230 MB (100 MB since 0069). A first build takes a few minutes
  and needs git, network access and Chrome or Edge (for the format cache).
- Conversions run in the webview: large files use memory, and p2r3/convert's
  FFmpeg is unavailable, so video depends on an installed FFmpeg.
- Updating is a commit bump; the bridge depends on its globals
  (`handlerDefs`, `traversionGraph`, `tryConvertByTraversing`) and its
  "Built initial format list." log line.

# 0066: Highlighting from extensions, and what LaTeX Workshop needed

**Context.** Extends 0033. Extensions that bring a language did not color it:
their TextMate grammars were left out. LaTeX Workshop showed more gaps. Its
commands ended in a JSON error, "View PDF" did nothing, and an open PDF kept
showing the old pages after a build.

**Decision.**

- **The engine is VS Code's own**: `vscode-textmate` with `vscode-oniguruma`
  (WebAssembly). It loads with the first file that needs a grammar.
- **Grammars become CodeMirror languages** (`grammars.ts`). Both work line by
  line, so a grammar is a stream parser: each line is read whole, and its
  scopes become the syntax tags that the editor has. Themes, comparisons,
  Markdown code blocks and notebooks get the colors without knowing about it.
- **Grammars that VS Code has built in** (TypeScript, CSS, Pug and so on) are
  what extensions refer to for embedded code. They come from `tm-grammars`,
  one file each, loaded when a grammar asks. Injected rules (`injectTo`) work.
- **CreaCore's own parsers stay first** where they read a language fully,
  as folding, symbols and selection use their tree. Languages with rough
  rules only are marked `basic`, and there the extension is used.
  `vscode.grammars` can change that to always or never.
- **Other modules can add languages** through `registerLanguages`. Open
  editors follow at once.
- **Language configuration files** give comments, brackets, indentation and
  folding markers.
- **Providers** for folding, colors in the text (a swatch that changes them)
  and selection steps (Expand and Shrink Selection).
- **`readFile` gives a Buffer**, as VS Code does in practice. Extensions
  call `toString()` on it for the text; on a plain `Uint8Array` that gives
  numbers, which was the JSON error.
- **`vscode.open` and `vscode.openWith`** open CreaCore's own editor for the
  file, beside the active one when asked.
- **An open PDF is shown again** when another program writes it, in the same
  place, once the file is complete. Not with unsaved changes, and
  `documents.autoReload` turns it off.

**Consequences.**

- Limits per line (20,000 characters, 300 ms) keep a slow grammar from
  holding up the app; the rest of such a line stays plain.
- There is no LaTeX support of our own beyond simple colors. Building needs
  the extension and a TeX installation.
- Not yet: custom editors. Jumping between source and PDF works in LaTeX
  Workshop's own viewer in the browser, not in CreaCore's PDF editor.
- Defaults that an extension sets for one language only (`[latex]`) are not
  used.

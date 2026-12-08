# 0018: Code editor on CodeMirror 6; file type icons

**Context.** Code files need syntax highlighting and some navigation, but
not a full language server setup. Files should also show icons by type, as
in VS Code.

**Decision.**
- The text editor uses CodeMirror 6 instead of a textarea. Monaco was
  considered but is much larger and brings its own workbench concepts;
  CodeMirror is modular and fits the app's own commands and theming.
- Grammars load on demand per file type (`code/languages.ts`): Lezer
  grammars for TypeScript and JavaScript, HTML (also used for Svelte and
  Vue), CSS, JSON, Markdown, Python, Rust, YAML, XML, SQL, C and C++, Java,
  Go and PHP, and legacy modes for TOML, shell, PowerShell, Lua, Ruby,
  Swift, C#, Kotlin, Dart, GLSL, Dockerfile, INI, diff and CMake.
- Colors come from design tokens (`--cc-syntax-*`, `--cc-editor-*`), so the
  Theme Editor covers code too (category "Code Editor").
- Editor options are settings (Code Editor category): font size, tab size,
  spaces or tabs, indentation detection, word wrap, line numbers, current
  line, bracket matching, auto-closing brackets, folding, suggestions and
  selection matches. They apply live through CodeMirror compartments.
- Navigation without a language server: Go to Line (Ctrl+G), Go to Symbol
  (Ctrl+Shift+O, from the syntax tree), Go to Definition (F12 or
  Ctrl+click) within the file, into files it imports with a relative or
  `#lib/` path, and on import paths and Markdown links. Quick Open
  (Ctrl+P) searches the project's files by name or path; Rust lists them
  (`fs_list_files`) with the explorer and `search.exclude` patterns.
- File icons come from material-icon-theme (MIT). A script
  (`scripts/generate-icon-theme.ts`) builds a compact manifest; the SVGs are
  bundled assets fetched on first use. The `workbench.iconTheme` setting
  chooses Material, Minimal (outline icons) or None. Icons show in the
  explorer, editor tabs, Open Editors and Quick Open.

**Consequences.**
- No cross-project "find all references" or type-aware completion; those
  would need language servers, which can be added later as a module.
- The icon manifest adds about 150 KB to the main bundle.

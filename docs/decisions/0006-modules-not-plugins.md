# 0006: Internal modules now, public plugins later

**Context.** The spec wants an extensible architecture. It also wants the
video editor, audio editor, Obsidian integration and a public plugin
ecosystem *not* to be implemented yet.

**Decision.**
- Built-in features are **modules** (`app/module.ts`) with a declarative
  `register()` phase and a lazy `activate()` phase.
  - Activation is triggered by a command, a panel or editor, or a workspace
    event.
  - Each module declares its dependencies and gets a disposable
    subscription store.
- Modules are trusted and get the full `Application`.
- A future public plugin API would wrap the same lifecycle with these
  additions:
  - a reduced, versioned context;
  - a manifest that declares contributions;
  - isolation, such as an iframe or worker, for untrusted code.

**Consequences.** Contribution points (commands, menus, panels, editors,
workspaces, settings, status bar items) are already data-driven. A plugin
host can reuse them without changing the shell.

See ADR 0010 for turning modules on and off at runtime.

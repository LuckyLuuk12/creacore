# 0010: Features are modules that can be turned on and off live

**Context.** Users should be able to turn features off without restarting,
for example the terminal or the theme editor. Before this change, the
workbench module registered almost everything, so the only unit that could
be switched was "the whole app".

**Decision.**
- Each feature is its own module. A module has a `category` (Core, Editors,
  Tools, Appearance, Help) and an optional `required` flag. Separate modules
  are: workbench (required core), open editors, output, notification
  center, terminal, theme editor, welcome page, text files, scratch buffers
  and graphics.
- `ModuleHost.disable(id)` disposes the module's contributions (its
  `ctx.subscriptions`), then marks it `disabled`. Modules that depend on it
  are disabled first. `enable(id)` enables its dependencies, runs
  `register()` again, and activates it if its activation is `startup` or
  its workspace is active.
- Disabled ids are persisted in the `modules` state document. Disabled
  modules are skipped at startup.
- The application reacts to unregistrations: panels of a disabled module
  are removed from the layout, its editors are closed (after confirmation in
  the Plugins editor when documents are unsaved), and if its workspace was
  active the default workspace is shown.
- The Plugins editor (Preferences > Plugins, Mod+Shift+X) lists modules by
  category with a switch, state, and dependencies.

**Consequences.**
- A module must put every registration and listener in
  `ctx.subscriptions`. Anything it leaves outside keeps running after it is
  turned off.
- Module-level singletons (such as the terminal service) are created in
  `activate()` and cleared by a disposable, so turning a module back on
  starts from a clean state.
- The UI still calls them "plugins". They are trusted, built-in modules;
  ADR 0006 still applies to third-party code.

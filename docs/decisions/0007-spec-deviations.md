# 0007: Deviations and clarifications

These are ambiguities in `app_design.md` and how Phases 1–4 resolved them.

| Topic | Spec | Implementation | Reason |
|---|---|---|---|
| Document tabs | Shown with the toolbar / workspace area | Tabs belong to the editor area's dock groups, so each split group has its own tab strip | Splitting documents requires per-group tabs |
| Workspace vs documents | Unspecified | Workspaces arrange tool panels. Documents stay open across workspace switches | Matches Blender and VS Code. Switching never loses work |
| Explorer / projects | Listed among panels | Deferred to Phase 5. "Open Editors" stands in for it | Needs project and file-system design first |
| Test editor | Not specified | A minimal **Scratch** text editor exercises documents, dirty state, splits and hot exit | Lets Phases 3–4 be verified without starting the graphics editor |
| Graphics workspace | Phase 6 | Registered with placeholder Layers and Properties panels and lazy activation | Proves module and workspace wiring only |
| Keybindings | "Customizable shortcuts" | Single-stroke bindings with user overrides, a `-command` removal entry, and a recording UI. No chords | Chords add state-machine complexity that no current command needs. Added later for extensions (ADR 0050) |
| Configurability | Not specified in detail | Customizable bars, collapsible groups, a theme editor and a navigable settings editor | Requested by the product owner. See ADR 0009 |
| Closed panels | Not specified | Reopened at their declared default location, not their last position | Simpler and predictable. Revisit if users ask for it |
| Settings scopes | "Settings" | User scope plus per-workspace overrides | Workspaces need different defaults, for example panel visibility |
| Popout windows | Not specified | Not implemented | See ADR 0002 |
| shadcn-svelte | Listed | Deferred | See ADR 0003 |

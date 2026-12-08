# 0003: Bits UI + design tokens; shadcn-svelte deferred

**Context.** The spec lists Bits UI, shadcn-svelte and Lucide. shadcn-svelte
copies Tailwind-styled components into the repo. The phases implemented so
far mostly need application chrome: menus, dialogs, palette, toasts and
dense controls. That chrome must be themeable with tokens and match Dockview.

**Decision.**
- Use **Bits UI** primitives (Menubar, DropdownMenu, Dialog) directly,
  styled with plain CSS and `--cc-*` design tokens (`styles/tokens.css`).
  Light and dark themes are token sets keyed by `data-theme`.
- Use **Lucide** (`@lucide/svelte`) for icons.
- Do **not** add Tailwind or shadcn-svelte yet. Shared components live in
  `components/ui` and follow shadcn's naming, so shadcn components can be
  adopted later where they save work (for example forms and data tables in
  Phase 5 and later).

**Consequences.** There is no Tailwind build step or utility-class churn.
If shadcn-svelte is adopted later, its theme variables have to be mapped to
our tokens, which is one small file.

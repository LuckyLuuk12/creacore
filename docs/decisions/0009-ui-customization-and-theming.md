# 0009: User customization of the shell and themes

**Context.** CreaCore should be configurable well beyond what
`app_design.md` describes:

- every bar and button can be reordered, moved or hidden;
- every hidden item can be shown again from the bar it lived in;
- panel areas collapse;
- every design token can be edited live, saved as a theme, and imported or
  exported;
- settings stay easy to navigate.

## Containers, zones and items

`CustomizationService` (`core/customization`) is a single place that stores
how the user arranged each container:

- the item order per *zone*;
- the zone each item lives in;
- which items are hidden.

A *container* is a group of zones. The toolbar is one container with the
zones `toolbar.start`, `toolbar.center` and `toolbar.end`. The status bar
has `statusbar.left` and `statusbar.right`, and the menubar has a single
zone.

Containers keep their own registries (`ToolbarRegistry`,
`StatusBarRegistry`, `MenuRegistry`). They pass their current items through
`arrange()`, so a module never has to know about customization.

State lives in the `customization` document. Ids of items that are not
currently registered are kept, so the items of a module that loads lazily
keep their place.

The shell renders each zone with `CustomizableZone`, which supports
HTML5 drag and drop within and across zones. Each container is wrapped in
`ContainerMenu`, a right-click menu with these entries:

- hide, move left/right and move to another zone, for the item under the
  pointer;
- "Show in <container>", a checklist of all its items;
- a direct "Show ..." entry for each hidden item;
- reset.

Settings > Interface Layout lists the hidden items of every container as
well, so nothing can get lost.

Items marked `locked` can be moved but not hidden. Use this for items that
are the only way to reach something.

Items marked `hiddenByDefault` start hidden; the user shows them from the
container's context menu, and that choice is stored (`shown`), so it holds
after updates. The default toolbar keeps only Explorer, Accounts, the theme
button, Theme Editor and Settings visible. Source Control, Open Editors,
Terminal, Command Palette, Toggle Bottom Panel and Plugins are hidden by
default; their panels and commands work as before.

## Hideable buttons in editors and panels

Button rows inside editors and panels (the image editor's tool strip and
options bar, the compare toolbar, the PDF toolbar, the explorer, source
control and terminal buttons, the Colours panel and the empty tab) are not
zones: their buttons depend on the editor's state, so they stay in their
components' markup. Each row is wrapped in `HideableGroup` and each button
or control in `Hideable` (`shell/customize/`). A Hideable registers itself
with the customization service while mounted (`registerHideable`, counted
per id, so two open editors share one entry) and renders nothing when
hidden. Right-clicking the row offers Hide "X", a checklist of the row's
controls and Reset; the state is stored with the other hidden items, so it
applies to every editor of that kind and survives restarts.

- Text fields, selects and areas marked `data-no-hide-menu` (the colour
  swatches, which use right-click to pick the secondary colour) keep their
  own right-click.
- Keyboard shortcuts of hidden buttons keep working; hiding is about space,
  not about turning features off.
- Rows show only the controls mounted at the time (the options bar shows
  the current tool's options), but Reset also restores controls seen
  earlier.
- New button rows should use the same two components, so the principle
  holds everywhere.

## Collapsible panel groups

Dockview's built-in collapsing only applies to its special edge groups,
and each edge can hold only one of those. Instead, `GroupCollapseController`
pins a group to its tab-strip size with size constraints and stores the size
to expand back to. The direction follows the parent split:

- stacked groups shrink vertically;
- side-by-side groups shrink sideways and turn their tab strip vertical.

A group can be collapsed or expanded four ways:

- the chevron in its header;
- a double-click on empty tab space;
- the tab context menu;
- `Mod+J` for the bottom area.

The full-width group along the bottom (Terminal, Output, Notifications)
does not keep its tab strip when collapsed: it shrinks to nothing and the
status bar shows its front panel with an up chevron (`workbench.bottomPanel`,
context key `bottomPanelMerged`). Clicking it, or `Mod+J`, expands it.

Clicking a tab of a collapsed group expands it. The collapsed state is saved
per workspace together with the layout.

The parent split direction is read from Dockview's DOM classes, because the
API does not expose it. This is covered by the browser checks and must be
re-verified on Dockview upgrades.

## Themes

`ThemeService` keeps the built-in themes (Dark and Light) and a library of
user themes in the `themes` state document. A theme is a base scheme plus
token overrides.

The token catalog is read from the stylesheets (`--cc-*` on `:root` and
`:root[data-theme=...]`). New tokens therefore appear in the Theme Editor
automatically, and are categorized by name and typed by value (color,
length, font, number).

The Theme Editor edits the *active* theme live:

- Editing a built-in theme first creates an editable copy.
- Colors get a picker that keeps alpha.
- Lengths get a numeric field.
- Every value has a free-text field, validated with `CSS.supports`.

The theme button in the toolbar toggles light and dark while only the
built-in themes exist. Once a custom theme is saved it opens a list of all
themes (System, the built-in ones, then custom ones), with Toggle
Light/Dark and the Theme Editor below.

The dark theme steps its surfaces apart (app gaps, editor, title bar, tab
strips, toolbar, side panels, popups, darkest to lightest) and gives the
status bar a soft blurple. Title bar, toolbar and status bar have their own
tokens (`bg-titlebar`, `bg-toolbar`, `bg-statusbar`, `fg-statusbar`,
`bg-statusbar-hover`), as do the brand gradient (`brand-gradient`) and the
two start buttons of the empty editor area (`new-image`, `new-text`, each
with a `-to` gradient end).

Theme files are YAML: `name`, `kind`, and `tokens` with short names such as
`accent`. JSON is accepted on import because it is valid YAML.

## Settings navigation

The Settings editor has:

- a category sidebar with counts and scroll tracking;
- search with highlighting;
- `@modified` and `@category:` filters;
- a "per workspace" badge on settings that can differ per workspace;
- links to the Theme Editor and Keyboard Shortcuts.

**Consequences.** New shell surfaces should register zones and go through
`arrange()` rather than hardcoding layout. New colors and sizes should be
`--cc-*` tokens, so that they become themeable automatically.

# 0063: Icon collections, icons per file type, and folded settings

**Context.** File icons were Material, Minimal or none, in CreaCore as well as
in Windows Explorer (ADR 0031). The settings page showed every setting of
every module in one long list.

**Decision.**

- **Six collections.** Material, Material in gray, Pages, Tiles, Outlines and
  Minimal. The last four are drawn by us (`core/icons/drawn-icons.ts`) from
  the kind of a file, a color and outlines of Lucide, so they need no new
  package. Letters are strokes and not text: the icons look the same outside
  the webview, where no font is certain.
- **An icon is a short text** such as `material:react`, `tiles:video-MP4` or
  `own:3f2a...`. `workbench.fileIcons` maps file types to these. Pictures of
  the user become PNGs of 256 pixels in a file of their own (`file-icons`), so
  the settings stay small and no foreign SVG reaches the rest of the app.
- **Explorer follows** (`system.explorerIcons`): the same collection, or
  another. Icons are drawn into `.ico` files that are named after the icon,
  since Explorer remembers icons by their path. A new registration writes over
  the old one, so a type is never without its app in between.
- **Types that other apps open** show the icon of that app, because Windows
  ties icons to the app. `system.explorerIconsForOthers`, off by default,
  changes the icon there for the types the user chose, for this user only. It
  is the one place where we change something of another app: the old value is
  kept under `Software\CreaCore\ReplacedIcons` first, and comes back when the
  choice or CreaCore goes. An icon that the app has set again itself stays.
  Programs and shortcuts are never changed.
- **Settings are folded per category** (`workbench.settings.expanded` turns
  that off). A search unfolds what it finds. It takes words in any order and,
  only when nothing matches as typed, forgives mistakes
  (`core/search/words.ts`): exact matches never drown in guesses.

**Consequences.** File types that an app keeps together, such as `.txt` and
`.log`, change their icon in Explorer together. Icons per type only work there
for single extensions, not for names or `.test.ts`. Own pictures are not
synced with the settings.

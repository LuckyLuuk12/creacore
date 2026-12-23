# 0064: Project templates

**Context.** Starting a Minecraft plugin, a website or a desktop app means
the same files every time, with other names and versions. IntelliJ IDEA has
forms for that. People also want to use their own folders and repositories.

**Decision.** An optional module (`templates`, off by default) with a page,
New Project: choose a template, fill in its form, and a folder is made.

- **A template is a folder.** `creacore-template.json` in it describes the
  form. Without that file the folder is copied as it is. Files and their names
  have places such as `{{name}}` and `{{name.kebab}}`, and blocks with
  `{{#if tailwind}}`. The filters are words behind a dot, because Windows
  allows no `|` in the names of files. Braces that name no field stay: JSX and
  GitHub Actions use them too.
- **The templates of CreaCore are our own files**, one text per template in
  `builtin/`, after the official starters. They work offline and in the
  browser, and every combination of choices is tested. Versions of npm
  packages and crates are ranges, so the package manager takes the newest that
  fits. Only Minecraft needs exact versions that belong together: those are
  looked up at Paper, Fabric, NeoForge and Gradle when the project is made,
  with the versions we know as a fallback.
- **A template names a source of versions, never an address.** So a template
  of somebody else cannot make CreaCore ask any server.
- **Repositories** are cloned without history, hooks and links, into a
  temporary folder, by the git of the computer, so private ones work with the
  sign-in it has. Only https and ssh addresses are allowed. The web version
  reads public repositories through the site of GitHub.
- **Nothing runs without a yes** (as in ADR 0051). Commands of a template are
  shown as they will run. Those of our own templates that install packages are
  turned on in the form, all others are off, and those of other people always.
  They run in the terminal, where they can be seen and stopped.
- **Files stay in the project.** Names that lead out of it, that Windows
  cannot have, or that are in `.git` stop the making. What was made until then
  goes to the recycle bin.
- **Gradle** projects get the wrapper of Gradle itself, with the checksum of
  the download in its settings.

**The manifest.**

| Key | What it is |
| --- | --- |
| `name`, `description`, `category`, `icon` | How it is listed |
| `fields` | The form: `id`, `label`, `type` (`text`, `choice`, `boolean`, `version`), `default`, `options`, `help`, `required`, `pattern`, `message`, `when`, and for versions `source` (`paper`, `fabric`, `neoforge`, `datapack`, `resource-pack`) and `min` |
| `values` | Worked out from the fields: a text, a list of `{ when, value }`, or `{ latest, for, otherwise }` with `fabric-loader`, `fabric-loom`, `fabric-api`, `neoforge`, `gradle-plugin:<id>` or `npm:<name>` |
| `only` | Files (`src/kotlin/`, `**/*.md`) that come along when a condition holds |
| `plain` | Files that are copied without looking for places |
| `icons` | Pictures to draw from the name: `path`, `size`, `shape` (`tile` or `mark`) |
| `include` | Pieces of CreaCore: `gradle-wrapper` |
| `commands` | `run`, `windows`, `label`, `when`, `optional` |
| `folder`, `open` | The name of the folder, and the file to show first |

Filters: `lower`, `upper`, `kebab`, `snake`, `flat`, `camel`, `pascal`,
`path`, `json` (between double quotes) and `xml`. Conditions: `kotlin`,
`!kotlin`, `pm == bun`, `minecraft >= 1.21.4`, with `&&` and `||`.

**Consequences.** Our templates have to follow new major versions of their
tools by hand. Submodules of a repository do not come along.

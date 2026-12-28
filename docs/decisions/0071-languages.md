# 0071: Other languages, put in while building

Status: Accepted

## Context

CreaCore was only in English. The app and the website have about 6,200 texts
in 450 files. The usual way, a key for every text (`t('explorer.rename')`),
would change nearly all of those files and make the code harder to read and
search.

## Decision

- The source stays in plain English. A Vite plugin
  (`scripts/i18n/transform.ts`) finds the texts people see while building and
  puts `t()` around them. The English text is the key.
- It knows texts by their place (markup, attributes such as `title`,
  properties such as `label` and `description`, notifications, errors) and by
  looking like a sentence. It leaves alone what is a value: comparisons, logs,
  ids, keybindings and defaults of settings. A text it cannot recognise gets a
  `t()` in the source: ``t(`${n} items`)``.
- One JSON file for each language in `src/lib/i18n/locales`: English, Dutch,
  French, German and Spanish to start with. A text that is missing there shows
  in English, so new features do not wait for translations.
- `{0}` stands for a value. `{0} bestand || {0} bestanden` has a form for one
  and a form for several.
- The language is `workbench.language` in the settings: that of the device, or
  a choice. The website has a menu for it, and shares the choice with the web
  app. It loads before the app does, so changing it takes a restart, which
  CreaCore offers.
- Many texts are read when their module runs, so the language has to be there
  first. `hooks.client.ts` loads it, and the build puts that in a file apart
  from the rest of our code. The build stops when other code gets in front of
  it (`languageFirst()` in `vite.config.ts`): the dev server does not show it.
- Dates, numbers and names of keys (Strg, Maj) follow the language. The
  command palette and the search in the settings also find the English names.
- No library: what is needed of one is about a hundred lines.

## Not translated

- Terms and privacy page: a translation of those needs somebody who can judge
  it.
- Messages of the operating system, git, FFmpeg and the native side, the
  Output log, errors in the files of plugin and template makers, and what VS
  Code extensions show.
- Names of new files, and content that is written into files.

## Adding or changing texts

- `bun run i18n` shows what each language lacks and no longer needs;
  `bun run i18n --missing nl` prints the missing texts to fill in.
- A new language: a file in `locales` and a line in `LANGUAGES`
  (`src/lib/i18n/index.ts`).
- Changing an English text makes a new key: change it in the languages too.
- Code must not compare with a text that is shown. Compare ids, or keep the
  text in one constant.
- Tests run without the plugin, so they see English.

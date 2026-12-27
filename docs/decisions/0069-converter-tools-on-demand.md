# 0069: Converter tools on demand

## Context

p2r3/convert (0038) was 229 MB of the app. Most of it is a few tools that
many people never use. It also contains small Windows and Linux programs that
it puts a page or script into (HTML to .exe). Norton removed one of them,
which would make the whole installer suspect.

## Decision

- **Taken out of the build** (`scripts/convert-tools.ts`): Pandoc, Typst,
  GopherJS and the program maker. `scripts/build-convert.ts` moves their files
  to `resources/convert-optional`, one zip per tool, and writes
  `creacore-tools.json` into the build: every file with its size and checksum.
  The format list is made before that, so it still has every format.
- **Published** in one release, `converter-tools`, by every build
  (`release.ts converter-tools`). A pack is named after its contents and stays:
  installed versions refer to it, and an update downloads nothing again unless
  the tool changed.
- **Downloaded** by the backend (`convert_tools.rs`) into the local app data.
  The webview only names a tool; the address is fixed. Only the files the
  manifest lists are unpacked, each checked first. The `p2r3` scheme serves
  them where the build would have had them.
- **Routes** only use tools that are here. A second graph with every tool
  tells which formats a download would add, and when the best route is much
  better than the one at hand (`WORTH` in `bridge.js`).
- **Asked first**, with size, origin and, for the program maker, a warning
  about antivirus programs. An installed program that can do the work goes
  first, without a question. "Offer Tools to Download" turns all of it off;
  "Show Conversion Tools" lists, downloads and removes them.
- **The program maker** is only built on GitHub or with `--programs`, so that
  antivirus programs leave developers alone. Other builds do not list .exe
  and .elf as targets.

## Consequences

- The converter in the installer is 100 MB instead of 229 MB.
- The `converter-tools` release must not be deleted, and a build made by hand
  can only download packs that were published.
- Antivirus programs can still remove the program maker after the download.
  Files are looked for before every conversion, so the app then offers it
  again instead of writing a broken program.

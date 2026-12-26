# Contributing to CreaCore

Bug reports, ideas and pull requests are all welcome. For anything larger than
a small fix, please open an issue first, so that no work is done twice.

## Getting started

You need [Bun](https://bun.sh) and [Node.js](https://nodejs.org) in the
versions named in `package.json`, and for the desktop app
[Rust with Tauri's requirements](https://v2.tauri.app/start/prerequisites/).

```sh
bun install
bun run dev        # in the browser, at http://localhost:1420, with a demo folder
bun run app:dev    # the desktop app
```

The first start also builds the file converter, which downloads its own
packages once.

## Before a pull request

```sh
bun run check      # types
bun run test       # tests of the interface
cd src-tauri && cargo test
```

The same checks run on the pull request.

## How things are done here

- **Where code goes** is described in [architecture.md](../docs/architecture.md).
  Every editor or tool is a module in `src/lib/modules`. The reasons behind
  larger choices are in [docs/decisions](../docs/decisions/README.md): add one
  when you make such a choice.
- **Make it optional.** Behavior that some people will not want gets a setting,
  and tools for a special use are off by default.
- **Opened files stay harmless.** Opening a file or folder never starts
  anything, and commands run only after someone saw and approved them.
- **Tokens stay in the backend.** They never reach the page.
- **Name new dependencies** in the pull request, with the reason for them.
- **Writing** is short and plain, without em dashes.
- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org):
  `feat: ...`, `fix: ...`. They become the release notes.

Every change that lands on `master` is released by itself as a new version,
except changes to documentation and to most files of this folder. With
`[skip ci]` or `[skip release]` in the message of the last commit, a push does not
release either.

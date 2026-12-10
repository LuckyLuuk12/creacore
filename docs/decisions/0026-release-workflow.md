# 0026: Releases from main or master with computed versions

**Context.** Every change on main or master should become a GitHub
release with installers for Windows, macOS and Linux. The version must go
up by itself, and Windows installers (MSI) only accept MAJOR.MINOR.PATCH
with major and minor at most 255 and patch at most 65535.

**Decision.**
- `.github/workflows/release.yml` runs on every push to main or master
  (not for changes to docs or Markdown only) and by hand. Jobs: check and
  test, then version and draft release, then builds (Windows, macOS on
  Apple Silicon and Intel, Linux) with `tauri-action` uploading into the
  draft, then publish. A failed build deletes the draft.
- The version is computed, not committed (`scripts/release.ts next`, logic
  and tests in `scripts/release/`):
  - the newest `v*` tag with its patch raised by one;
  - `[minor]` or `[major]` in the commit message raises that part instead;
  - when package.json holds a higher version (raised by hand with
    `bun run release:set 1.0.0` and committed), that version is used.
  - Versions above the MSI limits stop the release with a message.
- `scripts/release.ts apply` writes the version into package.json,
  tauri.conf.json and Cargo.toml on the build machine only, so a release's
  app reports its own version.
- In-app updates: with the repository variable `TAURI_UPDATER_PUBKEY` and
  the secret `TAURI_SIGNING_PRIVATE_KEY` (and `..._PASSWORD`), `apply`
  turns on `createUpdaterArtifacts` and points the updater at
  `releases/latest/download/latest.json` of the repository. The builds
  upload their signed bundles; the publish job then writes `latest.json`
  once from their `.sig` files (`bun scripts/release.ts updater-json`).
  Letting every build update it raced: two builds replacing the same
  release asset failed with "Not Found" or dropped a platform. Without
  the keys releases build without the updater (ADR 0008).
- In-app updates on Windows: the updater starts the installer and ends
  the app at once, so the app downloads first, saves its state, then
  installs. The NSIS hook `NSIS_HOOK_PREINSTALL`
  (`src-tauri/windows/installer-hooks.nsh`) waits, in update mode and for
  at most 20 seconds, until `creacore.exe` is no longer in use; checked
  while the app was still exiting, the installer's own check reported
  "Insufficient permissions to close CreaCore" and stopped the update.
- `CREACORE_DISCORD_CLIENT_ID` (repository variable) is built in for
  Rich Presence (ADR 0025).
- Tool versions live in package.json only: `packageManager` and `volta`
  pin Bun and Node for developers using Volta, `engines` states the
  minimum, and CI reads the same fields (`setup-bun` with
  `bun-version-file`, `setup-node` with `node-version-file`). Raising a
  version is one edit in package.json. Actions are on releases that run on
  the Node 24 runtime.

**Why not a pre-push hook or a commit back.** A hook runs on one
developer's machine only, not for merges made on GitHub. Committing the
bumped version back from CI needs push rights past branch protection and
triggers another run. Tags are the record of what was released, so the
next version is derived from them.

**Consequences.**
- package.json and the other files keep the base version (0.1.0 now);
  released apps carry the real one. Raise the base when starting a new
  minor or major line.
- macOS builds are not signed or notarized yet; Gatekeeper asks users to
  confirm the first start. Windows builds are not code signed either
  (SmartScreen warns).
- The updater signing key pair is created and kept by the publisher
  (`bun tauri signer generate`); it is never in the repository.

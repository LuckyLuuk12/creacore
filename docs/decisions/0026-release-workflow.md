# 0026: Releases from main or master with computed versions

**Context.** Every change on main or master should become a GitHub
release with installers for Windows, macOS and Linux, and an APK for
Android. The version must go
up by itself, and Windows installers (MSI) only accept MAJOR.MINOR.PATCH
with major and minor at most 255 and patch at most 65535.

**Decision.**
- `.github/workflows/release.yml` runs on every push to main or master
  (not for changes to docs, Markdown or files for GitHub itself only) and
  by hand. It is one run for everything that belongs to a push: the Rust
  tests and the web version (0044) are jobs of it too, and hold no release
  back. Everything for pull requests and upkeep is one run as well,
  `checks.yml`; it also compiles the Rust code for Linux and Android,
  without building an APK. Jobs of `release.yml`: check and test, then version and draft release, then builds (`build.yml`, called
  per platform) with `tauri-action` uploading into the release.
  - Windows builds first on its own and the release is published as soon
    as it is in, with a `latest.json` for Windows only: most users are on
    Windows, and testers get the update without waiting for macOS.
  - macOS (Apple Silicon and Intel) and Linux build alongside and upload
    into the published release; a last job rewrites `latest.json` with every
    platform that built, and fails the run if any did not.
  - Until then the updater on macOS and Linux finds no entry for its
    system; the app reads that as "no update yet", not as an error.
  - Android builds alongside too (the `android` job, not `build.yml`): a
    release APK for arm64 and armv7 phones, signed with the keystore in the
    secret `ANDROID_KEYSTORE` (base64 `.jks`) with `ANDROID_KEYSTORE_PASSWORD`,
    `ANDROID_KEY_PASSWORD` (secrets) and `ANDROID_KEY_ALIAS` (a variable or secret). The job writes them into
    `src-tauri/gen/android/keystore.properties` (ignored by git), which
    `app/build.gradle.kts` reads. Without the keystore the job only warns:
    an unsigned APK cannot be installed. Android has no in-app updater;
    the APK (`CreaCore_<version>_android.apk`) is a download on the release.
  - A failed Windows build deletes the draft; a failed macOS, Linux or
    Android build leaves the release published without it.
- A push does not release when the message of its last commit has
  `[skip ci]` (GitHub then starts no workflow at all), `skip-ci` (the same,
  checked by the workflows) or `[skip release]` (only the release is left
  out). The changes go into the next release.
- The version is computed, not committed (`scripts/release.ts next`, logic
  and tests in `scripts/release/`):
  - the newest `v*` tag with its patch raised by one;
  - `[minor]` or `[major]` in the commit message raises that part instead;
  - when package.json holds a higher version (raised by hand with
    `bun run release:set 1.0.0` and committed), that version is used.
  - Versions above the MSI limits stop the release with a message.
- Release notes are the commits since the previous `v*` tag
  (`bun scripts/release.ts notes <tag> [file]`, `scripts/release/notes.ts`):
  grouped by Conventional Commit type (Features, Fixes, ...), each line
  linking its commit, ending with a "Full Changelog" comparison link.
  GitHub's own generated notes list merged pull requests only, which this
  repository does not use. The title bar's CreaCore card shows these notes
  and turns the "Full Changelog" line into a link beside "See Release".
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
- The Android keystore is too (`keytool -genkeypair -v -keystore
  release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias creacore`).
  Every update must be signed with the same key, or phones refuse to
  install it over the old version: keep a backup.

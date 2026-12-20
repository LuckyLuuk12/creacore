# 0042: In-app updates on Android

**Context.** The desktop app updates itself with Tauri's updater plugin
(ADR 0008), which has no Android support. Reinstalling each release by hand
is tedious, and an updater that installs code from the internet must not be
a way to install anything other than a genuine CreaCore release, even when
someone can tamper with the network.

**Decision.**
- The Android app reads the same `latest.json` as the desktop app, from the
  endpoint and public key that `scripts/release.ts apply` writes into
  release builds. CI signs the APK with the updater's private key (`tauri
  signer sign`) and uploads `CreaCore_<version>_android.apk` with its `.sig`;
  `latest.json` lists it as `android-universal`.
- `commands/mobile_update.rs` does the download, with these checks:
  - HTTPS only, on every redirect.
  - The APK URL must be a release download of the endpoint's own
    repository, end in `.apk` and be for a newer version (semver).
  - The frontend cannot name a URL: it can only download "the update the
    last check found", which the native side stored.
  - The minisign signature is checked while downloading. A file that fails
    is deleted; only a verified file is renamed to `updates/update.apk`.
- `MainActivity` (`CreaCoreUpdates.install()`) then checks that the APK is
  this app's package, signed with the same certificate as the installed
  app, and has a higher version code. Only then does it hand the file to
  Android's installer through the app's FileProvider. If installing apps
  needs the user's permission first, it opens that settings page, and the
  update continues once the user is back.
- Android's installer asks the user to confirm, checks the signing
  certificate again, and restarts the app.

**Consequences.**
- A tampered or substituted APK fails three independent checks: the
  updater key, the app's own signing certificate and Android's update
  rule. An attacker would need both the updater's private key and the
  Android keystore.
- The app declares `REQUEST_INSTALL_PACKAGES`. That's fine for APKs from
  GitHub, but Google Play does not allow it for an app like this, so a Play
  Store build would have to leave the updater out.
- Changing the Android keystore means users must uninstall and reinstall
  once, and in-app updates cannot bridge that change. Keep a backup of the
  keystore.

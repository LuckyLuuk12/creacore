# 0044: A web version that runs entirely in the browser

**Context.** CreaCore should also open in a browser, without installing
anything, at a domain of its own. It is hosted on Cloudflare's free tier, so
there must be no server code to pay for. There is also no reason for a
person's files to leave their device. The desktop app already ran in a plain
browser for development, with an in-memory demo folder in place of the file
system.

**Decision.**
- **One codebase, two targets.** The web version is the same SvelteKit app,
  built with `bun run build:web` (`scripts/build-web.ts`) into `build-web/`.
  Native calls already sat behind `isTauri()` and dynamic imports of
  `@tauri-apps/*`, so the web bundle never loads Tauri code. Modules that
  need the native side are marked `desktopOnly` and left out of the web
  version (`app/modules.ts`): Terminal, Accounts, File Converter, File
  Types, Discord and VS Code Extensions.
  Commands and menu items that only make sense on a computer carry
  `when: 'isTauri'` (Reveal in File Explorer, Open in Default App).
- **Files stay on the device** (`app/web-fs.ts`), in two kinds of places
  with their own paths, routed by `native-project.ts` like `/@device` paths:
  - `/Browser Storage/...`: the site's private storage (the origin private
    file system). Every modern browser has it, phones included. Writing uses
    writable streams, or a sync access handle in a worker where a browser
    lacks them. The first write asks the browser to keep the files
    (`navigator.storage.persist`).
  - `/@folder/<name>/...`: a real folder the person picked with the File
    System Access API (Chrome and Edge on computers), or dropped onto the
    app. Handles are kept in IndexedDB. After a reload the browser asks
    again before CreaCore may use the folder; that needs a click, so a
    notification offers "Allow" (`application.svelte.ts`).
  - Open Folder picks a real folder where the browser can, and opens browser
    storage elsewhere. The Files places list browser storage (with its
    quota), the picked folders and "Open a Folder...".
  - Files come in by drag and drop, "Upload Files..." and "Upload
    Folder..." in the explorer, or File > Open (which copies the chosen file
    into `Browser Storage/Uploads`). They leave by "Download". Save As asks
    for a name in an in-app dialog, since browsers cannot pick a path.
  - Browsers have no trash, so deleting asks once and is permanent (as on
    phones). Removing a picked folder only forgets it. Changes by other
    programs inside a picked folder are not watched; Refresh shows them.
  - Errors keep the `{kind, message}` shape of native commands.
- **State** (settings, layout, session, undo histories) lives in IndexedDB
  (`IndexedDbStateStorage`), which holds far more than localStorage.
  Documents an older build left in localStorage move over on first read.
- **Offline and updates.** A service worker (`src/service-worker/index.ts`)
  serves the page network first with a cached fallback, and caches hashed
  app files on first use, so nothing large is downloaded ahead of time. Only
  web builds register it (`app/web-updates.ts`); the desktop app never does.
  A new deploy waits until the person picks "Reload" in a notification. The
  app is installable (`manifest.webmanifest`, written by the build).
- **Hosting.** `wrangler.jsonc` serves `build-web/` as static assets with a
  single-page fallback and no Worker script, so requests cost nothing.
  (Since 0073 a small Worker runs for `/api/` only, for Live Share links.)
  The `web` job of `.github/workflows/release.yml` deploys on every push to
  master (except for docs and Markdown only) when the
  repository has the `CLOUDFLARE_API_TOKEN` secret and the
  `CLOUDFLARE_ACCOUNT_ID` variable. The domain is set in `wrangler.jsonc`.
- **Security.** The build writes `_headers` with a strict Content Security
  Policy: scripts from the site only (plus the hash of SvelteKit's inline
  start script and `wasm-unsafe-eval`), connections only to the site and
  Hugging Face (models for Remove Background), no framing of the app.
  HTML previews already run in sandboxed frames without `allow-same-origin`,
  so a previewed page cannot reach the site's storage or picked folders.
- **Media.** Pictures, videos and sound play from blob URLs of the files
  themselves (`app/media-url.ts`), so nothing is copied; a rewritten file
  gets a new URL. Thumbnails, probing and the timeline's waves and colours
  use the browser's own players, as the desktop app does without FFmpeg.
  The video editor exports in the browser (`modules/video/web-export.ts`):
  frames are decoded with WebCodecs (mediabunny, the player where it cannot
  read a format), drawn on a canvas with each clip's place, crop, turn,
  colour and fades, and encoded with WebCodecs into MP4, WebM, MOV or MKV,
  with the first codecs the browser can encode. Sound is mixed offline with
  Web Audio, with the same equalizer, volume and volume points as the
  preview. WAV exports the sound alone.
- **Git** (`app/web-git.ts`): isomorphic-git works on the files through a
  small Node-style file system over `web-fs.ts`, behind the same `git`
  facade as the desktop app, so Source Control works unchanged: create a
  repository, status (with ignored files), stage, unstage, discard, commit,
  diff, history, branches and stashes. Commits need a name and email; the
  panel asks once and saves them in the repository's config. Fetch, pull,
  push and publishing are hidden: git hosts do not allow requests from web
  pages (no CORS), and a relay server would see every repository and token.
- **Spotify** (`modules/spotify/web-backend.ts`) talks to Spotify directly,
  with the same rules as the desktop side (reading listed paths only,
  reordering by moving ranges, never removing). Sign-in is PKCE in a popup
  that returns to `/spotify-callback.html` (written by the build, with its
  script in a file so the CSP needs no exception) and hands the code back
  over a BroadcastChannel, since the site's opener policy cuts the popup
  off. The person registers `https://<site>/spotify-callback.html` in their
  Spotify app, as they register the loopback address for the desktop app.
  A web page cannot hide tokens from its own scripts: the refresh token
  sits in this browser's IndexedDB and access tokens in memory, protected
  by the CSP (scripts from the site only). The service worker never
  caches `.html` pages other than the app, so the one-time code is not kept.
- **Device Sync** (`modules/sync/web/`) pairs the browser with the apps
  and opens their shared folders, with no server, not even for setting up
  the connection. A browser cannot open TCP connections, so the apps also
  take WebRTC data channels on the sync port (UDP, `src-tauri/src/net/
  webrtc.rs`, using str0m with pure-Rust crypto), the way "WebRTC direct"
  works: the app is ICE-lite with a fixed certificate, and the invitation
  carries its fingerprint (`f`). The browser chooses its own ICE username
  and password (the same random text, starting `cc1`) and writes the
  app's answer itself, so one scan pairs and the browser reconnects by
  itself later. The data channel is only a pipe: inside it runs the same
  Noise handshake (`web/noise.ts`, checked byte for byte against the app's
  library) and the same messages as over TCP, handed to the same code
  (`NetService::accept`), so the same checks apply. WebRTC's own encryption
  is a second layer that is not relied on. The browser can only connect:
  it shares no folders and refuses every request from the other side. Its
  key and paired devices are in this browser's IndexedDB.
- **Size limit.** Cloudflare serves files up to 25 MiB, and the build fails
  above it. ONNX Runtime's full WebGPU build (27 MB) is over it, so the web
  version ships two others (`vite.config.ts`) and loads one: a WebGPU build
  that needs a newer browser feature (17 MB, `WebAssembly.Suspending`:
  Chrome and Edge 137), or the plain one (14 MB). Without that feature or a
  suitable card, Remove Background, captions and enlarging run on the
  processor.

**Consequences.**
- Real folders need Chrome or Edge on a computer. Firefox, Safari and
  phones use browser storage, with upload and download to move files.
- Browser storage can still be cleared by the person (site data) or, if
  the browser refuses to keep it, under storage pressure. The places panel
  shows how much is used.
- Without native helpers, the web version cannot: play or thumbnail videos
  the browser cannot play, export GIF or MP3, keep the pitch of sped-up
  sound in an export, convert Office files, save pictures in formats other
  than PNG, JPEG and WebP, or reach git remotes. Exports are built in memory, so very
  long ones are limited by the browser's memory.
- Scripts inside a previewed HTML page do not run on the web: the frame
  inherits the app's policy. Serving previews from a separate origin would
  lift this.
- Device Sync from the web works on the same network only (no STUN or
  TURN server, which would see addresses or relay traffic), and in
  browsers that let a page set its ICE username (Chrome, Edge, Firefox; not
  Safari). Apps that cannot bind the UDP port leave the fingerprint out of
  their invitations, and the web version then says to update or restart
  sync there. Two web versions cannot pair with each other.

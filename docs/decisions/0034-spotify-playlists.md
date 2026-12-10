# 0034: Spotify playlists

**Context.** Users want to manage their Spotify playlists from CreaCore:
a truly random shuffle (that can be undone), sorting by more than
Spotify's own sort options, grouping (for example by genre), and one view
of the playlists of several Spotify accounts. Playlists must never lose
songs, even when a long change is cut short by a lost connection or a
crash. CreaCore does not replace the Spotify player.

**Decision.**
- A `spotify` module, opt-in (`enabledByDefault: false`).
- **Sign-in** is OAuth with PKCE in the user's browser (no client
  secret), redirected to `http://127.0.0.1:43821/callback`, where the
  native side (`spotify.rs`) listens for five minutes. The user registers
  their own Spotify app and enters its client ID (setting
  `spotify.clientId`); a build can include one with
  `CREACORE_SPOTIFY_CLIENT_ID`. A new Spotify app is on the Personal
  tier: it works for its owner (who needs Premium) and up to five accounts
  added in the developer dashboard; all users need the Business tier.
- **Tokens stay native.** Refresh tokens are kept in the operating
  system's credential store (`keyring`); access tokens only in memory.
  The webview asks for data through `spotify_get`, which allows GET
  requests to a short list of paths (playlists, their items, artists,
  audio features, devices). Requests renew the token on 401, wait out
  429 rate limits and retry brief server errors.
- **No command can remove or replace a playlist's items.** Reordering uses
  only Spotify's "move a range" request (`spotify_move`); the only other
  change is adding items (`spotify_add`, to put back songs that went
  missing). However a reorder ends, every song is still in the playlist,
  with its "date added". Replacing all items at once would be faster but
  would reset those dates and lose songs if it stopped halfway.
- **Reorder engine** (`arrange.ts`, `reorder.ts`): items are keyed by URI
  and occurrence, so duplicates stay separate. The moves are planned from
  what Spotify has right now, moving runs that are already in the right
  order together, and the result is read back and checked: missing or
  doubled moves are corrected in another pass. Songs added elsewhere
  meanwhile go to the end; songs removed elsewhere are reported, with an
  offer to add them back.
- **History and recovery.** Before every change the current order is
  saved (the last 30 per playlist, `spotify-history-<id>`), so any change
  can be rolled back from the playlist's "Earlier orders". The running
  change is written to a journal (`spotify-journal`) before the first move
  and removed after the check; a journal entry left at launch offers
  Continue, Undo or Leave as it is. A change can be stopped between
  moves.
- **Orders**: shuffle (Fisher-Yates with the browser's cryptographic
  random numbers), sort by title, artist, album, date added, release
  date, duration, popularity, explicit, album type, added by, track
  number, decade, genre (the genre of a song's artists most common in the
  playlist) and, when Spotify still gives them to the app, audio features
  (tempo, energy, ...); reverse. Any of these can run within groups
  (genre, artist, album, decade, ...), with groups by name, size or at
  random. Every change is a preview until "Apply to Spotify".
- **Views**: a Spotify panel (left toolbar) shows the playlists of every
  signed-in account merged into one list (a playlist in several libraries
  once, using an account that may change it), with CreaCore's own
  folders: the Web API does not show Spotify's folders. Playlists open in
  an editor tab (also from File, Open Spotify Playlist, and the command
  palette). Playlists the account does not own and that are not
  collaborative are read-only.
- **Accounts**: the accounts module gained providers for other services;
  Spotify accounts appear in Manage Accounts, Sign In and Sign Out.
- **Playing**: "Play in Order" starts the playlist on the user's active
  Spotify device with Spotify's shuffle off (Premium); otherwise the
  playlist opens in Spotify.
- **The Web API as changed in February 2026**: playlist items are read and
  moved at `playlists/{id}/items` (each entry's song under `item`), with
  `tracks` as a fallback for older API versions. Apps can only read the
  songs of playlists the account owns or collaborates on; other playlists
  are shown read-only with that reason. Artist genres come from single
  artist requests when the request for many artists at once is refused.
  Popularity and the account's product are no longer given; the options
  that need them disappear.
- Shuffling the whole playlist is the main action (playlist header, panel
  row, command palette), with "Shuffle and Play", because Spotify's own
  shuffle is unreliable on large playlists. Shuffle is also an "order" that
  can run within groups.
- The browser preview and the tests use an in-memory demo library that
  behaves like the 2026 API, with the same move behavior.

**Consequences.** Large reorders take one request per move (a full
shuffle of n songs takes about n moves), so they are slower than a
replace, which is why they show progress and can be stopped and resumed.
Spotify's own folders stay invisible. Audio features are unavailable to
Spotify apps registered since late 2024; those options then disappear.
Linux builds need `libdbus-1-dev` for the credential store.

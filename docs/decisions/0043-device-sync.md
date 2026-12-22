# 0043: Device sync over an encrypted, permission-checked network API

**Context.** Users want CreaCore on a phone and on a computer to reach each
other's files: edit the phone's files on the computer and the other way
round. A listening socket is a new way into the machine, so it must not
give anyone on the same network (or a paired device beyond what it was
given) access to the system.

**Decision.**
- The Sync module (`modules/sync`) is on by default on phones only (on
  computers it is turned on in Plugins). Either way the network is off
  until the user turns it on in the Devices panel, after a warning.
  "Disconnect All and Turn Off" closes every connection and the listener.
  The listener only runs while the module is loaded (`net_start`/`net_stop`).
- `src-tauri/src/net` holds the service. Each install has a Curve25519 key
  (`net/identity.key`); a device is identified only by its public key.
- Every connection is a Noise handshake (`snow`): `XX` between paired
  devices, `XXpsk3` while pairing. A key that is not paired is dropped right
  after the handshake, before any request is read. Failed handshakes are
  limited per address, with a cap on concurrent handshakes and a timeout.
- Pairing: one device shows an invitation (a QR code, or the same text to
  copy): its key, addresses, port and a one-time secret, valid 5 minutes and
  cancelled after 5 failed attempts. The other device scans or pastes it,
  checks the key it reaches matches the code, and the inviting device's user
  approves after comparing a six-digit code both devices derive from the
  handshake.
- No Tauri command is exposed to the network. Another device can only make
  these requests, each checked against the access its user gave: `fs.shares`,
  `fs.list`, `fs.stat`, `fs.read`, `fs.write`, `fs.mkdir`, `fs.rename`,
  `fs.delete`, `access.request` (asks this device's user; rate limited),
  and the ones below.
  Terminal, git, Node and the rest stay local because they would amount to
  running code on the other machine. A future MCP or automation API adds
  methods to this list deliberately, each with its own permission.
- **Sending files** (`send.offer`, `send.data`, `send.done`; `net/transfer.rs`)
  needs no access to shared folders, but this device's user says yes to each
  offer. The files go to one folder chosen here (Downloads at first), under
  names cleaned here, never over an existing file, and never more than was
  offered. The sender cannot name a folder. After a no, the same device has
  to wait before it can ask again.
- **Photo backup** is a send that goes to "CreaCore Backup" in the Pictures
  folder, by month, without photos that are already there. The first one
  asks; the yes is kept per device and can be taken back in Devices. The
  phone starts one by itself only when that is turned on there. Nothing is
  ever deleted on either side.
- **Shared clipboard** (`clipboard.set`) is off until turned on for a device
  on both sides. Only text copied inside CreaCore is sent: watching the
  system clipboard would pass on what a password manager puts there.
- Files are reachable only inside named shared folders. Paths are relative,
  checked component by component (no `..`, separators, drive letters,
  reserved Windows names) and canonicalized; the result must stay under the
  shared folder, and new paths may not go through symlinks. Writes go to a
  temporary file and are renamed when complete.
- Access per device: "see my shared folders" and "edit my shared folders".
  A phone pairing with a computer suggests giving the computer both; a
  computer suggests nothing. A computer shares no folders until the user
  adds one; Android starts with internal storage shared.
- CreaCore's own folders (config with the device key and `sync.json`,
  data, local data, cache, logs, state) are never reachable, even inside a
  shared folder: reading the key would let a device pose as this one, and
  changing the settings would widen its own access. They cannot be shared,
  and a change may not delete, rename or create a folder that contains one.
  Comparisons ignore case and resolve short (8.3) names.
- Turning sync off also stops connections still being made. An invitation
  pairs one device even if two finish the handshake at once. A paired
  device has at most 8 requests running here; names and platform strings it
  sends are cleaned (no control or invisible direction characters).
- Media files the app streams (`media:`) are readable across origins by the
  app only, never by HTML previews. Android keeps app data out of backups
  and phone-to-phone transfers, so the device key stays on the phone.
- The web version connects over WebRTC on the same port (UDP), with the
  same Noise handshake inside the data channel (docs/decisions/0044).
  Invitations then also carry the WebRTC certificate's fingerprint.
  It can send files; it receives none and has no shared clipboard.
- In the app, another device's files have paths `/@device/<id>/<share>/...`;
  `native-project.ts` sends those to the device, so folder windows and
  editors work on them unchanged. Copying between devices, watching and
  thumbnails are not supported for them yet.

**Consequences.** Pairing needs both devices on the same network (or a
reachable address). Windows asks whether CreaCore may accept connections the
first time sync is on. Peers are trusted by key, so forgetting a device in
Devices is final until it is paired again.

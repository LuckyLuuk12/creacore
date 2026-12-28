# 0073: Live Share

Status: Accepted

## Context

People want to work in one folder together, for free, without giving others
more than they mean to. A server that passes on all traffic costs money and
sees who works with whom. An account system has to be guarded for ever. And
the text editor keeps an undo history that must not undo what others typed.

## Decision

**Module** `modules/live-share`, on by default. Nothing of it runs or goes
online until somebody shares or joins. There is no toolbar button: it is in
the File menu, a file's right-click menu and the commands, with an item in
the status bar while a session lasts.

**Direct connections, no relay.** Host and guest connect with WebRTC from the
page (`peer.ts`), the same code on the desktop and in a browser. There are two
channels, so that a large file does not hold up typing. Cloudflare's free STUN
server tells a device its outside address. A part of all pairs of networks,
often estimated at 10 to 25%, allows no direct connection. The app says so,
and people can fill in a relay (TURN) server of their own.

**A link to find each other** (`worker/`, `link.ts`, `signal.ts`).
`https://creacore.kablan.nl/site/join#<room>.<key>`. This is the first server
code of CreaCore: a Worker with one Durable Object for each link, which sleeps
between messages and fits in the free plan. It passes on sealed messages
between a host and waiting guests, and stores only when the link ends, how
many guests came and a hash of what proves who is its host. The key comes
after the `#`, which browsers do not send. A link works for 5 minutes (1 to
15, a setting), and its end does not touch guests who are in. The service
checks the origin and limits size, number of messages, waiting guests and
connections per address.

**Meeting** (`crypto.ts`). Someone who got hold of the link could still sit in
between. So both sides make a key pair for this one time, and show a code of
six digits made from both keys and the link. The guest commits to its key
before it sees the host's, so whoever is in between cannot search for keys
that give the same code. The host compares the code and lets the guest in, to
view or to edit. Only then are addresses exchanged, sealed with the agreed
keys, together with the fingerprints that WebRTC checks.

**No accounts.** A name (at most 32 characters) and a small picture are kept
on the device and sent to the other side. Pictures are drawn again at 96
pixels, and only accepted as PNG, JPEG or WebP data. Each device also has a
lasting signing key that cannot be read out of the browser. With it, somebody
from an earlier session is recognised, and a known name with another key gets
a warning. Nothing is checked at startup.

**Trust.** Before a guest's app reads anything, a question names the host, the
folder and the plugins that can read its files. Another folder has its own
question. When the host opens another folder, sharing pauses at once. The host
does not wait; a notification offers to share the new one too.

**Files** (`net/live.rs`, `shared-folder.ts`). Guests see one folder, or one
file. They reach it at `/@device/live-.../`, like files of a paired device
(0043), so the explorer and the editors work unchanged. The native side checks
every path as it really is on disk, on top of the checks for paired devices.
`.git` is never shown, and names in a setting (`.env`, keys and the like) are
hidden. Guests who may edit can make, rename and delete (to the trash) but not
replace files: only text is changed, by editing it together. Local History
keeps the state before. The panel lists what guests changed, and marks files
that can run something.

**Text** (`text-room.ts`, `text-peer.ts`). With `@codemirror/collab` (MIT) the
host decides the order of edits, and moves late ones over the others. Both
sides do this one update at a time; moved over several at once, two people
typing in one place could end with different text (the random test found
this). Every participant has a copy without an editor (`TextPeer`), which the
code editors follow change by change. Their undo history only holds one's own
edits. Other editors of the same text (Markdown, tables, boards) are compared
as a whole. A file open at the host is saved there as always; one that is not
is written 2 seconds after a guest's change.

**Nothing runs at the guest.** Terminals and scripts do not start in a folder
of another device, notebooks do not run, Git does not look, and extensions
with Node.js never trust a live path.

## Consequences

- People in a session see each other's IP address; Cloudflare sees those of
  who makes or opens a link.
- WebKitGTK, which the Linux app uses, has no WebRTC by default. The app then
  points to the web version.
- A guest in a browser trusts the code that the website serves.
- Somebody who may edit can change a script that the host runs later. The
  panel marks it, but the host has to look.
- Files other than text can only be viewed. They follow the host when opened
  again.
- The session ends when the host closes CreaCore.
- Uploading the website now also uploads the Worker, with its first Durable
  Object migration.
- To try it on one computer: `bunx wrangler@4 dev --port 8787 --var DEV:1`,
  `VITE_LIVE_SERVICE=http://localhost:8787` in `.env.local`, then open
  `http://localhost:1420` and `http://[::1]:1420`, which count as two devices.

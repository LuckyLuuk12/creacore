# Security

## Reporting a problem

Please do not open a public issue. Use
[a private report](https://github.com/LuckyLuuk12/creacore/security/advisories/new)
instead. Useful to include:

- what someone could do with it, and what they need for that;
- the steps, and an example file if one is involved;
- your system and the version of CreaCore.

CreaCore is made in spare time. You will get an answer as soon as possible, and
credit in the fix if you want it.

## Versions

Only the newest release gets fixes. CreaCore can update itself, and the web
version is always the newest.

## What counts

Above all: a file, folder, extension or web page that makes CreaCore run
something, read or write files elsewhere, or send data away without asking.
Also tokens that end up in the page or in a file, and updates that could be
replaced by something else.

What an extension or script does after you allowed it to run is up to its
author. How CreaCore protects against files of others is described in
[decision 0065](../docs/decisions/0065-opened-files-stay-harmless.md).

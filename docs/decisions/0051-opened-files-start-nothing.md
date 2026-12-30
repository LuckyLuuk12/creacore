# 0051: Opened files start nothing

**Context.** A downloaded folder can bring its own settings for the tools
CreaCore uses. Git runs programs named in a repository's `.git/config`
(`core.fsmonitor`, file filters, `diff.*.textconv`) even for `git status`,
which CreaCore asks for as soon as a folder opens.

**Decision.** What happens by itself, or only looks, starts no program that
an opened file names. What a person starts with a button works as in a
terminal, hooks and filters included.

- **Git** (`git/mod.rs`): status, diffs, history and blame run with
  `fsmonitor`, text converters and signature checks off, and with the file
  filters the repository itself defines off. Filters of Git LFS and
  git-crypt stay on when they are called by their bare name, and so do all
  filters from the person's own settings. Changes inside submodules are not
  looked at, as those have settings of their own; a submodule on another
  commit still shows. Auto Fetch runs no hooks and skips repositories that
  set their own SSH command, credential helper or transport.
  Searching subfolders for repositories only looks at files, and skips a
  `.git` file that points to another computer, as opening it would connect.
  See 0065 for the other places a repository can name.
- **Notebooks** (`kernel.rs`): the Python environments beside a notebook are
  known by their `pyvenv.cfg`. Their Python runs only after the person agreed
  to run the notebook.
- **FFmpeg** (`video.rs`, `LOCAL_ONLY`): every input may only be a local
  file, so a playlist dressed as a video cannot reach the internet in any
  FFmpeg version.
- **Scripts** (`scripts.ts`): names with quotes of any kind, also curly
  ones (PowerShell takes them for quotes), or hidden characters are left out.
- **API Client**: environment files are read into objects without a
  prototype.
- **Received files** (`net/transfer.rs`) get the mark Windows gives
  downloads, so it warns before running a program. Photo backups do not.

**Consequences.** A repository with its own unusual filter can show files
as changed that a terminal does not. Fetch, Pull, Commit and scripts still
trust the repository: they should be used only on folders one trusts.

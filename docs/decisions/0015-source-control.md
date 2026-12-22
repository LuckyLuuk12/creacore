# 0015: Source control through the git command line

**Context.** Users want to stage, commit, pull and push from inside the
app, as in VS Code.

**Decision.**
- Rust runs the installed `git` program instead of linking libgit2. This
  reuses the user's credentials, credential helpers, SSH agent, hooks and
  configuration, and keeps the binary small. Commands run with
  `GIT_TERMINAL_PROMPT=0` so a missing credential fails instead of hanging,
  and without a console window on Windows.
- Status is parsed from `git status --porcelain=v2 --branch` into a
  typed structure with branch, upstream, ahead and behind counts and one
  entry per changed file. Paths are returned absolute.
- Remote and branch actions go through one command, `git_remote`, with an
  allowed list of actions: fetch, pull (fast-forward only), pull with
  rebase, push, publish, checkout, create branch, init, stash and stash pop.
- The `git` module shows a Source Control panel (Ctrl+Shift+G), a read-only
  diff editor (syntax coloured: the old and new sides are rebuilt from the
  hunks and highlighted with the code editor's grammar and theme, through
  `highlightLines` in `text-files/code/highlight.ts`), a status bar item with the branch and ahead and behind
  counts, and colors files in the explorer through the file decoration
  registry. Status refreshes when files change and when the window gets
  focus. `git.autoFetch` fetches every few minutes; `git.smartCommit`
  commits all changes without asking when nothing is staged.
- Files and folders that git ignores (`git status --ignored=matching`) are
  shown faded in the explorer, with everything inside an ignored folder;
  `git.fadeIgnored` turns it off. Fading wins over change colors.
- **Several repositories.** The open folder can hold more than one, as a
  "projects" folder does. `git_repositories` looks for `.git` in the
  subfolders without starting git (`git.searchDepth`, 4 levels; not in
  hidden folders, links, or folders of packages and build results). The
  panel lists what it finds and works on the chosen one, which is
  remembered per folder; each keeps its own commit message. With more than
  eight there is a filter, and those with something to commit or sync come
  first. Commands for a
  file use the innermost repository it is in. A repository inside another
  is not offered as a new file of the outer one. A new or removed
  repository is noticed when folders outside all known ones change, or
  with Refresh.
- **Commit button.** The arrow next to it chooses between Commit and Commit
  & Push (`git.commitButton`). It changes the button instead of acting at
  once, so nothing is pushed by a click in a menu.

**Consequences.**
- Git must be installed; the panel says so otherwise. The browser preview
  has no git.
- Pushing to a remote that asks for a password in the terminal fails with
  git's message; a credential helper is needed.
- Merge conflicts are shown but resolved in the text editor; there is no
  merge editor yet.

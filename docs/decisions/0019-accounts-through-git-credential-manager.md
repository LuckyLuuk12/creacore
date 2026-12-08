# 0019: Accounts through git's credential manager

**Context.** Users want to sign in to GitHub, GitLab or another host once,
stay signed in, and push or publish repositories from the app.

**Decision.**
- The app does not run its own OAuth flow. Sign-in asks git's credential
  helper (`git credential fill`). With Git Credential Manager, which ships
  with Git for Windows and exists for macOS and Linux, that opens the
  host's browser sign-in once and stores the token, refreshing it when the
  host uses expiring tokens (GitLab), in the operating system's credential
  store. This is the same login git in the terminal uses, and it needs no
  OAuth app registration of our own.
- Tokens stay in Rust. The webview only receives the account (host, user
  name, display name, avatar URL), which the `accounts` state document
  keeps for the account menu.
- Without a credential manager, users can sign in with a personal access
  token; it is checked against the host's API and handed to the helper
  (`git credential approve`).
- **Publish** creates the GitHub repository through the API
  (`POST /user/repos`), adds it as `origin` and pushes. GitLab projects are
  created by the first push (push-to-create, with the chosen visibility as
  a push option). Other hosts take the URL of an empty repository. A
  failed push removes the new remote again so publishing can be retried.
- Sign out removes the stored login with `git credential reject`.

**Consequences.**
- Git Credential Manager must be installed for browser sign-in; the app
  explains this and offers the token route otherwise.
- Signing out in the app also signs git in the terminal out of that
  account, since the login is shared.
- Creating repositories inside an organization is not offered yet.

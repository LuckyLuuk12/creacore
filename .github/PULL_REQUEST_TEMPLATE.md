<!-- Title: a Conventional Commit, such as "feat: ..." or "fix: ...". It becomes a line in the release notes. -->

## What and why

<!-- What changes for the person using CreaCore? Link the issue with "Closes #123" if there is one. -->

## How it was tested

<!-- Which checks you ran, and where you tried it: desktop (which system), browser, phone. -->

## Screenshots

<!-- Before and after, for anything that can be seen. Remove this section otherwise. -->

## Checklist

- [ ] `bun run check` and `bun run test` pass
- [ ] `cargo test` in `src-tauri` passes (when Rust code changed)
- [ ] New behavior that people may not want has a setting
- [ ] Opening a file still starts nothing by itself, and no token reaches the page
- [ ] Larger decisions have a record in `docs/decisions`

# 0001: Stack versions

**Context.** The specification names Tauri 2, Svelte 5 (runes), SvelteKit,
TypeScript, Vite and Bun. I checked the current versions in December 2026.

**Decision.**
- **Tauri 2.x** (CLI/API 2.13): the stable line. It matches the spec.
- **SvelteKit 3** with `adapter-static` (`fallback: index.html`, `ssr = false`)
  as a single-page app; Tauri serves the built files.
  - SvelteKit 3 removed `svelte.config.js` and the `$lib` alias. The config
    lives in the `sveltekit({...})` Vite plugin.
  - Internal imports use Node subpath imports (`#lib/*` in `package.json`)
    with explicit file extensions. Relative imports stay extensionless.
- **Svelte 5.60** with runes only; there are no legacy stores in new code.
- **TypeScript 6.0** (strict, `noUncheckedIndexedAccess`). TypeScript 7 (the
  native compiler) is not yet supported by `svelte-check`.
- **Vite 8**, **Vitest 5** for unit tests, **Bun** as package manager and
  script runner.

**Consequences.** Import paths look like `#lib/core/x.ts`, which is unusual
for older SvelteKit code. Upgrading TypeScript waits for svelte-check
support.

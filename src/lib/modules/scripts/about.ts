import type { ModuleDefinition } from '#lib/app/module.ts';

export const scriptsModule: ModuleDefinition = {
	id: 'scripts',
	name: 'Project Scripts',
	desktopOnly: true,
	category: 'Tools',
	description: 'Lists the scripts of package.json, Cargo, Make and others, and runs them in the terminal.',
	enabledByDefault: false,
	suggestFor: { folder: (names) => ['package.json', 'cargo.toml', 'makefile', 'justfile', 'composer.json', 'deno.json'].some((n) => names.includes(n)) },
	dependencies: ['terminal'],
	load: async () => (await import('./index')).scriptsParts
};

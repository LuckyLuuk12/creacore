import type { ModuleDefinition } from '#lib/app/module.ts';

export const vscodeModule: ModuleDefinition = {
	id: 'vscode-extensions',
	name: 'VS Code Extensions',
	desktopOnly: true,
	description: 'Install VS Code extensions from Open VSX: themes, commands, and language extensions for go to definition, references, hover and completion (with Node.js in the desktop app). Experimental.',
	category: 'Tools',
	enabledByDefault: false,
	activation: 'startup',
	load: async () => (await import('./index')).vscodeParts
};

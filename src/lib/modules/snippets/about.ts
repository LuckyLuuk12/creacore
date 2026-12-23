import type { ModuleDefinition } from '#lib/app/module.ts';

export const snippetsModule: ModuleDefinition = {
	id: 'snippets',
	name: 'Snippets',
	category: 'Editors',
	description: 'Your own pieces of code: type a short text in the code editor and pick the snippet. Also reads the snippets in .vscode of a project.',
	enabledByDefault: false,
	suggestFor: { files: ['code-snippets'] },
	dependencies: ['text-files'],
	load: async () => (await import('./index')).snippetsParts
};

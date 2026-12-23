import type { ModuleDefinition } from '#lib/app/module.ts';

export const ebooksModule: ModuleDefinition = {
	id: 'ebooks',
	name: 'E-books',
	category: 'Editors',
	description: 'Reads e-books (.epub): contents, search, letter size and colours to your liking, and it opens where you stopped.',
	enabledByDefault: false,
	suggestFor: { files: ['epub'] },
	load: async () => (await import('./index')).ebooksParts
};

import type { ModuleDefinition } from '#lib/app/module.ts';

export const resourcePackModule: ModuleDefinition = {
	id: 'resource-pack',
	name: 'Resource Pack',
	category: 'Game Development',
	description: 'Checks Minecraft resource packs for missing models, textures and sounds, edits versions, languages and sound events, and exports a zip.',
	enabledByDefault: false,
	suggestFor: { folder: (names) => names.includes('pack.mcmeta') },
	load: async () => (await import('./index')).resourcePackParts
};

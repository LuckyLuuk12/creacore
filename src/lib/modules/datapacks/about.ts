import type { ModuleDefinition } from '#lib/app/module.ts';

export const datapacksModule: ModuleDefinition = {
	id: 'datapacks',
	name: 'Datapacks',
	category: 'Game Development',
	description: 'For Minecraft Java Edition datapacks: suggestions while typing commands in functions, recipes as they look in the game, loot tables with chances, advancements and tags to click together, warnings for names that do not exist, and new packs for any version.',
	enabledByDefault: false,
	suggestFor: { files: ['mcfunction'], folder: (names) => names.includes('pack.mcmeta') && names.includes('data') },
	// Pictures of items come from the files that structures use.
	dependencies: ['text-files', 'nbt'],
	load: async () => (await import('./index')).datapacksParts
};

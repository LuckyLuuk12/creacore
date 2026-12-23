import type { ModuleDefinition } from '#lib/app/module.ts';

export const nbtModule: ModuleDefinition = {
	id: 'nbt',
	name: 'Minecraft Data (NBT)',
	category: 'Game Development',
	description: 'Opens the data files of Minecraft Java and Bedrock (.nbt, .dat, .schem, .litematic, .mcstructure and more) as a tree whose values can be changed, shows saved structures in 3D, replaces their blocks and exports them as 3D models.',
	enabledByDefault: false,
	suggestFor: { files: ['nbt', 'schem', 'schematic', 'litematic', 'mcstructure'], folder: (names) => names.includes('level.dat') },
	load: async () => (await import('./index')).nbtParts
};

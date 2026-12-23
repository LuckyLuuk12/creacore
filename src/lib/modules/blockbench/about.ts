import type { ModuleDefinition } from '#lib/app/module.ts';

export const blockbenchModule: ModuleDefinition = {
	id: 'blockbench',
	name: 'Blockbench Models',
	category: 'Editors',
	description: 'Edit Blockbench (.bbmodel), Minecraft Java block and item models, Bedrock geometry and OptiFine entity models (.jem, .jpm) in 3D: cubes, groups, textures, UV, animations, and export as an image or glTF.',
	enabledByDefault: false,
	suggestFor: { files: ['bbmodel'] },
	load: async () => (await import('./index')).blockbenchParts
};

import type { ModuleDefinition } from '#lib/app/module.ts';

export const midiModule: ModuleDefinition = {
	id: 'midi',
	name: 'MIDI Player',
	category: 'Editors',
	description: 'Shows MIDI files as a piano roll and plays them with simple sounds, each instrument to be heard alone or left out.',
	enabledByDefault: false,
	suggestFor: { files: ['mid', 'midi'] },
	load: async () => (await import('./index')).midiParts
};

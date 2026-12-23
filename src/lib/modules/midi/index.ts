import Piano from '@lucide/svelte/icons/piano';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';

export const MIDI_PLAYER = 'midi.player';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'midi.volume': number;
		'midi.follow': boolean;
	}
}

const midiDocument = (path: string): DocumentInit => ({ typeId: MIDI_PLAYER, title: basename(path), resource: path, singletonKey: `${MIDI_PLAYER}:${path}` });

/** Shows and plays MIDI files. */
export const midiModule: ModuleDefinition = {
	id: 'midi',
	name: 'MIDI Player',
	category: 'Editors',
	description: 'Shows MIDI files as a piano roll and plays them with simple sounds, each instrument to be heard alone or left out.',
	enabledByDefault: false,
	suggestFor: { files: ['mid', 'midi'] },

	register({ app, subscriptions: subs, id }) {
		const category = 'MIDI';
		subs.add(
			app.settings.register([
				{ key: 'midi.volume', type: 'number', default: 70, min: 0, max: 100, title: 'Volume', description: 'How loud MIDI files play, in percent.', category },
				{ key: 'midi.follow', type: 'boolean', default: true, title: 'Follow While Playing', description: 'The notes scroll along with the music.', category }
			])
		);
		subs.add(
			app.editors.register({
				typeId: MIDI_PLAYER,
				label: 'MIDI',
				icon: Piano,
				owner: id,
				component: () => import('./MidiPlayer.svelte'),
				files: { extensions: ['mid', 'midi', 'kar', 'rmi'], first: ['mid', 'midi', 'kar'], priority: 'default', open: async (path) => midiDocument(path) },
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown } | undefined)?.path;
						return typeof path === 'string' ? midiDocument(path) : undefined;
					}
				}
			})
		);
	}
};

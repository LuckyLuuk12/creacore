import type { ModuleDefinition } from '#lib/app/module.ts';

export const spotifyModule: ModuleDefinition = {
	id: 'spotify',
	name: 'Spotify',
	category: 'Tools',
	description: 'Shuffle, sort and group your Spotify playlists, with a history of orders to go back to. Sign in with one or more Spotify accounts.',
	enabledByDefault: false,
	activation: 'startup',
	load: async () => (await import('./index')).spotifyParts
};

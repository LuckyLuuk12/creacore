import type { SpotifyService } from './service.svelte';

/** Reactive holder, so views that mount before activation finishes still get the service. */
export const spotifyState = $state<{ service?: SpotifyService }>({});

/** Document model of a playlist editor. */
export interface PlaylistModel {
	playlist: string;
	name: string;
}

export const SPOTIFY_PANEL = 'spotify.panel';
export const SPOTIFY_PLAYLIST = 'spotify.playlist';

export function playlistDocument(model: PlaylistModel) {
	return {
		typeId: SPOTIFY_PLAYLIST,
		title: model.name,
		singletonKey: `${SPOTIFY_PLAYLIST}:${model.playlist}`,
		model
	};
}

import Disc3 from '@lucide/svelte/icons/disc-3';
import ListMusic from '@lucide/svelte/icons/list-music';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { registerAccountProvider } from '#lib/modules/accounts/state.svelte.ts';
import { playlistDocument, spotifyState, SPOTIFY_PANEL, SPOTIFY_PLAYLIST, type PlaylistModel } from './state.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'spotify.clientId': string;
	}
}

/**
 * Spotify playlists: a merged library of every signed-in account, true
 * random shuffles, sorting and grouping by what Spotify knows about songs,
 * and a history of orders to go back to. Reorders only move songs, so a
 * playlist never loses one (docs/decisions/0034).
 */
export const spotifyModule: ModuleDefinition = {
	id: 'spotify',
	name: 'Spotify',
	category: 'Tools',
	description: 'Shuffle, sort and group your Spotify playlists, with a history of orders to go back to. Sign in with one or more Spotify accounts.',
	enabledByDefault: false,
	activation: 'startup',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.settings.register([
				{
					key: 'spotify.clientId',
					title: 'Spotify Client ID',
					description:
						'The client ID of a Spotify app (developer.spotify.com/dashboard) with the redirect URI http://127.0.0.1:43821/callback. Signing in asks for it when it is empty.',
					category: 'Spotify',
					type: 'string',
					default: ''
				}
			])
		);
		subs.add(
			app.panels.register({
				id: SPOTIFY_PANEL,
				title: 'Spotify',
				icon: Disc3,
				defaultLocation: 'left',
				owner: id,
				component: () => import('./SpotifyPanel.svelte')
			})
		);
		subs.add(
			app.toolbar.register({
				id: 'spotify.toggle',
				label: 'Spotify',
				zone: ToolbarZones.start,
				order: 40,
				icon: Disc3,
				command: `workbench.panel.${SPOTIFY_PANEL}.toggle`,
				toggled: `panelShown.${SPOTIFY_PANEL}`,
				owner: id
			})
		);
		subs.add(
			app.editors.register({
				typeId: SPOTIFY_PLAYLIST,
				label: 'Spotify Playlist',
				icon: ListMusic,
				owner: id,
				component: () => import('./PlaylistEditor.svelte'),
				session: {
					save: (document) => document.model,
					restore: (state) => {
						const s = state as Partial<PlaylistModel>;
						if (typeof s?.playlist !== 'string' || typeof s.name !== 'string') return undefined;
						return playlistDocument({ playlist: s.playlist, name: s.name });
					}
				}
			})
		);
		const commands = [
			{ id: 'spotify.signIn', title: 'Sign In to Spotify…' },
			{ id: 'spotify.signOut', title: 'Sign Out of Spotify…' },
			{ id: 'spotify.refresh', title: 'Refresh Playlists' },
			{ id: 'spotify.openPlaylist', title: 'Open Spotify Playlist…' },
			{ id: 'spotify.shufflePlaylist', title: 'Shuffle a Playlist…' },
			{ id: 'spotify.newFolder', title: 'New Playlist Folder…' }
		];
		for (const c of commands) subs.add(app.commands.register({ ...c, category: 'Spotify', owner: id }));
		subs.add(app.menus.registerItems([{ menu: 'file', command: 'spotify.openPlaylist', group: '1_new', order: 9 }]));
	},

	async activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		const { SpotifyService } = await import('./service.svelte');
		const service = new SpotifyService(app);
		spotifyState.service = service;
		subs.add({
			dispose: () => {
				service.dispose();
				if (spotifyState.service === service) spotifyState.service = undefined;
			}
		});
		await service.load();

		subs.add({
			dispose: registerAccountProvider({
				id: 'spotify',
				label: 'Spotify',
				icon: Disc3,
				accounts: () => service.accounts.map((a) => ({ id: a.id, label: a.name, description: a.product === 'premium' ? 'Premium' : (a.product ?? undefined) })),
				signIn: () => service.signIn(),
				signOut: (accountId) => service.signOut(accountId)
			})
		});

		const set = (command: string, handler: (...args: unknown[]) => unknown) => subs.add(app.commands.setHandler(command, handler));
		const pickPlaylist = async (placeholder: string, editableOnly = false) => {
			if (!service.accounts.length) {
				await service.signIn();
				if (!service.accounts.length) return undefined;
			}
			if (!service.playlists.length) await service.refresh();
			const list = service.playlists.filter((p) => !editableOnly || p.editable);
			const picked = await app.quickInput.show({
				placeholder,
				matchOnDescription: true,
				items: list.map((p) => ({
					id: p.id,
					label: p.name,
					description: `${p.total} songs${p.editable ? '' : ', read-only'}`,
					hint: service.accounts.length > 1 ? service.accountName(p.account) : p.owner.name,
					icon: ListMusic
				}))
			});
			return picked ? service.playlist(picked.id) : undefined;
		};

		set('spotify.signIn', () => service.signIn());
		set('spotify.signOut', async () => {
			if (!service.accounts.length) return app.notifications.info('You are not signed in to Spotify');
			const picked =
				service.accounts.length === 1
					? { id: service.accounts[0]!.id }
					: await app.quickInput.show({ placeholder: 'Sign out of…', items: service.accounts.map((a) => ({ id: a.id, label: a.name })) });
			if (picked) await service.signOut(picked.id);
		});
		set('spotify.refresh', () => service.refresh());
		set('spotify.openPlaylist', async (playlistId?: unknown) => {
			const playlist = typeof playlistId === 'string' ? service.playlist(playlistId) : await pickPlaylist('Open a Spotify playlist');
			if (playlist) app.editorArea.open(playlistDocument({ playlist: playlist.id, name: playlist.name }));
		});
		set('spotify.shufflePlaylist', async (playlistId?: unknown) => {
			const playlist = typeof playlistId === 'string' ? service.playlist(playlistId) : await pickPlaylist('Shuffle which playlist? (truly random, can be undone)', true);
			if (!playlist) return;
			const choice = await app.dialogs.confirm({
				title: `Shuffle "${playlist.name}"?`,
				message: `Puts all ${playlist.total} songs of the playlist in a new random order on Spotify, every order equally likely, so you can play it in order. Songs are only moved: none is removed, and "date added" stays. The order now is saved, so you can go back to it from Earlier orders.`,
				buttons: [
					{ id: 'play', label: 'Shuffle and Play', kind: 'primary' },
					{ id: 'shuffle', label: 'Shuffle', kind: 'secondary' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (choice === 'cancel') return;
			await service.shuffle(playlist.id, choice === 'play');
		});
		set('spotify.newFolder', async () => {
			const name = await app.dialogs.prompt({ title: 'New Playlist Folder', message: 'Folders are kept in CreaCore: Spotify does not let apps see or change its own folders.', placeholder: 'Folder name', okLabel: 'Create' });
			if (name?.trim()) service.createFolder(name.trim());
		});
	}
};

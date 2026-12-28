import { locale } from '#lib/i18n/index.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { openExternalUrl } from '#lib/app/native.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { keysOf, missing, shuffle as shuffleOrder, type PlaylistItem } from './arrange';
import { artistGenres, audioFeatures, listItems, listPlaylists, SpotifyError, spotifyBackend, type Playlist, type SpotifyAccount } from './api';
import { reorder, ReorderCancelled, type ReorderProgress } from './reorder';

/** A playlist in the merged library: the account used for it is the one that can change it, if any. */
export interface LibraryPlaylist extends Playlist {
	account: string;
	/** Every signed-in account that has it in its library. */
	accounts: string[];
	editable: boolean;
}

export interface Folder {
	id: string;
	name: string;
	collapsed?: boolean;
}

/** An earlier order of a playlist, to go back to. */
export interface SavedOrder {
	id: string;
	at: number;
	/** What happened next, e.g. "Before shuffle". */
	label: string;
	uris: (string | null)[];
}

/** A reorder that was started and has not finished (kept on disk until it has). */
export interface JournalEntry {
	playlist: string;
	account: string;
	name: string;
	label: string;
	desired: string[];
	/** The order before it started, to undo. */
	original: (string | null)[];
	startedAt: number;
}

export interface Operation {
	label: string;
	progress: ReorderProgress;
	controller: AbortController;
}

const HISTORY_LIMIT = 30;

/**
 * Spotify accounts, their merged playlist library, local folders, and
 * reordering with history and crash recovery.
 */
export class SpotifyService {
	accounts = $state<SpotifyAccount[]>([]);
	playlists = $state<LibraryPlaylist[]>([]);
	loading = $state(false);
	error = $state<string | undefined>(undefined);
	folders = $state<Folder[]>([]);
	placement = $state<Record<string, string>>({});
	/** Reorders running now, by playlist ID. */
	operations = $state<Record<string, Operation>>({});
	signingIn = $state(false);
	/** Spotify does not give this app audio features (apps registered since late 2024). */
	featuresUnavailable = $state(false);

	readonly genres = new Map<string, string[]>();
	readonly features = new Map<string, Record<string, number>>();
	readonly backend = spotifyBackend();

	#accountsDoc: PersistedDocument<{ accounts: SpotifyAccount[] }>;
	#libraryDoc: PersistedDocument<{ folders: Folder[]; placement: Record<string, string> }>;
	#journalDoc: PersistedDocument<{ entries: JournalEntry[] }>;
	#histories = new Map<string, PersistedDocument<{ orders: SavedOrder[] }>>();

	constructor(private readonly app: Application) {
		const onError = (error: unknown, phase: string) => app.logs.scoped('spotify').error(`Spotify state ${phase} failed`, error);
		this.#accountsDoc = new PersistedDocument(app.storage, { key: 'spotify-accounts', version: 1, defaults: () => ({ accounts: [] }), onError });
		this.#libraryDoc = new PersistedDocument(app.storage, { key: 'spotify-library', version: 1, defaults: () => ({ folders: [], placement: {} }), onError });
		this.#journalDoc = new PersistedDocument(app.storage, { key: 'spotify-journal', version: 1, defaults: () => ({ entries: [] }), debounceMs: 0, onError });
	}

	async load(): Promise<void> {
		await Promise.all([this.#accountsDoc.load(), this.#libraryDoc.load(), this.#journalDoc.load()]);
		this.accounts = [...this.#accountsDoc.value.accounts];
		this.folders = [...this.#libraryDoc.value.folders];
		this.placement = { ...this.#libraryDoc.value.placement };
		if (this.backend.demo && !this.accounts.length) this.accounts = [await this.backend.signIn(undefined)];
		void this.refresh();
		void this.#offerInterrupted();
	}

	accountName(id: string): string {
		return this.accounts.find((a) => a.id === id)?.name ?? id;
	}

	// ---- accounts ----------------------------------------------------------------------

	async signIn(): Promise<SpotifyAccount | undefined> {
		if (this.signingIn) {
			await this.backend.cancelSignIn();
			this.signingIn = false;
			return undefined;
		}
		const info = await this.backend.info();
		const clientId = this.app.settings.get('spotify.clientId')?.trim() || info.builtInClientId || undefined;
		if (!clientId) {
			const choice = await this.app.dialogs.confirm({
				title: 'Connect CreaCore to Spotify',
				message: `Spotify needs a client ID for CreaCore. Create an app at developer.spotify.com/dashboard (choose the Web API), add this redirect URI to it:\n\n${info.redirectUri}\n\nthen paste its client ID in the next step. A new Spotify app is on the Personal tier: it works for you (with Spotify Premium) and up to five other accounts you add under "User Management".`,
				buttons: [
					{ id: 'open', label: 'Open the Dashboard', kind: 'primary' },
					{ id: 'have', label: 'I Have a Client ID', kind: 'secondary' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (choice === 'cancel') return undefined;
			if (choice === 'open') await openExternalUrl('https://developer.spotify.com/dashboard').catch(() => undefined);
			const entered = await this.app.dialogs.prompt({
				title: 'Spotify client ID',
				message: `The redirect URI to add to the app: ${info.redirectUri}`,
				placeholder: '32 letters and digits',
				validate: (v) => (/^[a-z0-9]{16,64}$/i.test(v.trim()) ? undefined : 'A client ID has 32 letters and digits')
			});
			if (!entered) return undefined;
			this.app.settings.set('spotify.clientId', entered.trim());
			return this.signIn();
		}
		this.signingIn = true;
		try {
			const account = await this.app.notifications.withProgress({ title: 'Signing in to Spotify', source: 'Spotify', cancellable: true }, async (progress, signal) => {
				progress.report({ message: 'Finish signing in in the browser window that opened.' });
				signal.addEventListener('abort', () => void this.backend.cancelSignIn());
				return this.backend.signIn(clientId);
			});
			this.accounts = [...this.accounts.filter((a) => a.id !== account.id), account];
			this.#saveAccounts();
			this.app.notifications.success(`Signed in to Spotify as ${account.name}`, account.product && account.product !== 'premium' ? 'Playing from CreaCore needs Spotify Premium; everything else works.' : undefined);
			void this.refresh();
			return account;
		} catch (error) {
			const message = nativeErrorMessage(error);
			if (!/cancelled/i.test(message)) this.app.notifications.error('Could not sign in to Spotify', message);
			return undefined;
		} finally {
			this.signingIn = false;
		}
	}

	async signOut(id: string): Promise<void> {
		const account = this.accounts.find((a) => a.id === id);
		if (!account) return;
		const choice = await this.app.dialogs.confirm({
			title: `Sign out ${account.name}?`,
			message: 'CreaCore forgets this Spotify login. Your playlists and their history in CreaCore stay.',
			buttons: [
				{ id: 'out', label: 'Sign Out', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'out') return;
		await this.backend.signOut(id).catch(() => undefined);
		this.accounts = this.accounts.filter((a) => a.id !== id);
		this.#saveAccounts();
		this.playlists = this.#merge(this.playlists.flatMap((p) => p.accounts.filter((a) => a !== id).map((account) => ({ ...p, account }))));
	}

	#saveAccounts() {
		this.#accountsDoc.update((d) => {
			d.accounts = $state.snapshot(this.accounts) as SpotifyAccount[];
		});
	}

	// ---- the library --------------------------------------------------------------------

	/** Reads every account's playlists and merges them into one library. */
	async refresh(): Promise<void> {
		if (!this.accounts.length) {
			this.playlists = [];
			return;
		}
		this.loading = true;
		this.error = undefined;
		const lists = await Promise.all(
			this.accounts.map(async (a) => {
				try {
					return (await listPlaylists(a.id)).map((p) => ({ ...p, account: a.id }));
				} catch (error) {
					this.error = `${a.name}: ${nativeErrorMessage(error)}`;
					return [];
				}
			})
		);
		this.playlists = this.#merge(lists.flat());
		this.loading = false;
	}

	/** One entry per playlist; for one in several libraries, the account that may change it. */
	#merge(list: (Playlist & { account: string })[]): LibraryPlaylist[] {
		const byId = new Map<string, LibraryPlaylist>();
		for (const p of list) {
			const editable = p.owner.id === p.account || p.collaborative;
			const known = byId.get(p.id);
			if (!known) byId.set(p.id, { ...p, accounts: [p.account], editable });
			else {
				known.accounts.push(p.account);
				if (editable && !known.editable) byId.set(p.id, { ...p, accounts: known.accounts, editable });
			}
		}
		return [...byId.values()];
	}

	playlist(id: string): LibraryPlaylist | undefined {
		return this.playlists.find((p) => p.id === id);
	}

	// ---- folders (CreaCore's own: the Web API does not show Spotify's folders) -----------------

	#saveLibrary() {
		this.#libraryDoc.update((d) => {
			d.folders = $state.snapshot(this.folders) as Folder[];
			d.placement = $state.snapshot(this.placement) as Record<string, string>;
		});
	}

	createFolder(name: string): Folder {
		const folder = { id: `f${Date.now().toString(36)}`, name };
		this.folders = [...this.folders, folder];
		this.#saveLibrary();
		return folder;
	}

	renameFolder(id: string, name: string) {
		this.folders = this.folders.map((f) => (f.id === id ? { ...f, name } : f));
		this.#saveLibrary();
	}

	toggleFolder(id: string) {
		this.folders = this.folders.map((f) => (f.id === id ? { ...f, collapsed: !f.collapsed } : f));
		this.#saveLibrary();
	}

	/** Removes a folder; its playlists go back to the top level. */
	deleteFolder(id: string) {
		this.folders = this.folders.filter((f) => f.id !== id);
		this.placement = Object.fromEntries(Object.entries(this.placement).filter(([, f]) => f !== id));
		this.#saveLibrary();
	}

	moveToFolder(playlist: string, folder: string | undefined) {
		const next = { ...this.placement };
		if (folder) next[playlist] = folder;
		else delete next[playlist];
		this.placement = next;
		this.#saveLibrary();
	}

	// ---- extra facts for sorting ------------------------------------------------------------

	async loadGenres(account: string, items: PlaylistItem[], onProgress?: (done: number, total: number) => void): Promise<void> {
		const ids = items.flatMap((i) => i.artists.map((a) => a.id)).filter((id): id is string => !!id);
		await artistGenres(account, ids, this.genres, onProgress);
	}

	/** Loads audio features; false when Spotify does not give them to this app. */
	async loadFeatures(account: string, items: PlaylistItem[]): Promise<boolean> {
		if (this.featuresUnavailable) return false;
		try {
			await audioFeatures(account, items.flatMap((i) => (i.id && i.type === 'track' ? [i.id] : [])), this.features);
			return true;
		} catch (error) {
			if (error instanceof SpotifyError && (error.status === 403 || error.status === 404)) {
				this.featuresUnavailable = true;
				return false;
			}
			throw error;
		}
	}

	// ---- history -------------------------------------------------------------------------

	async #history(playlist: string) {
		let doc = this.#histories.get(playlist);
		if (!doc) {
			doc = new PersistedDocument(this.app.storage, { key: `spotify-history-${playlist}`, version: 1, defaults: () => ({ orders: [] }), debounceMs: 0 });
			await doc.load();
			this.#histories.set(playlist, doc);
		}
		return doc;
	}

	async history(playlist: string): Promise<SavedOrder[]> {
		return [...(await this.#history(playlist)).value.orders].reverse();
	}

	/** Saves an order (unless it equals the last one saved) and writes it to disk before returning. */
	async saveOrder(playlist: string, label: string, uris: (string | null)[]): Promise<void> {
		const doc = await this.#history(playlist);
		const last = doc.value.orders.at(-1);
		if (last && last.uris.length === uris.length && last.uris.every((u, i) => u === uris[i])) return;
		doc.update((d) => {
			d.orders = [...d.orders, { id: `o${Date.now().toString(36)}`, at: Date.now(), label, uris: [...uris] }].slice(-HISTORY_LIMIT);
		});
		await doc.flush();
	}

	async deleteOrder(playlist: string, id: string): Promise<void> {
		const doc = await this.#history(playlist);
		doc.update((d) => {
			d.orders = d.orders.filter((o) => o.id !== id);
		});
		await doc.flush();
	}

	// ---- reordering ---------------------------------------------------------------------------

	/**
	 * Puts a playlist in the given order on Spotify. The order before is
	 * saved first, and the job is written to disk, so a reorder cut short
	 * (even by a crash) can be continued or undone at the next launch.
	 */
	async apply(playlistId: string, desired: string[], label: string): Promise<boolean> {
		const playlist = this.playlist(playlistId);
		if (!playlist) throw new Error('This playlist is not in your library');
		if (!playlist.editable) {
			this.app.notifications.warn(`"${playlist.name}" cannot be changed`, 'Only playlists you made, or collaborative ones, can be reordered.');
			return false;
		}
		if (this.operations[playlistId]) {
			this.app.notifications.info(`"${playlist.name}" is being reordered already`);
			return false;
		}
		const controller = new AbortController();
		this.operations = { ...this.operations, [playlistId]: { label, controller, progress: { done: 0, total: 0, message: 'Reading the playlist…' } } };
		let entry: JournalEntry | undefined;
		try {
			const { items } = await listItems(playlist.account, playlistId);
			const original = items.map((i) => i.uri);
			await this.saveOrder(playlistId, `Before ${label.toLowerCase()}`, original);
			entry = { playlist: playlistId, account: playlist.account, name: playlist.name, label, desired, original, startedAt: Date.now() };
			await this.#journal((entries) => [...entries.filter((e) => e.playlist !== playlistId), entry!]);
			const result = await reorder({
				account: playlist.account,
				playlist: playlistId,
				desired,
				signal: controller.signal,
				onProgress: (progress) => {
					const op = this.operations[playlistId];
					if (op) this.operations = { ...this.operations, [playlistId]: { ...op, progress } };
				}
			});
			await this.#journal((entries) => entries.filter((e) => e.playlist !== playlistId));
			this.#updateSnapshot(playlistId, result.snapshot, result.items.length);
			if (result.missing.length) this.#reportMissing(playlist, result.missing);
			else
				this.app.notifications.notify({
					severity: 'success',
					title: `${label}: done`,
					message: `"${playlist.name}" is in its new order (${result.moves} move${result.moves === 1 ? '' : 's'}). Play it in this order, or undo from Earlier orders in the playlist.`,
					source: 'Spotify',
					actions: [{ label: 'Play in Order', primary: true, run: () => void this.play(playlistId) }]
				});
			return true;
		} catch (error) {
			const stopped = error instanceof ReorderCancelled;
			const actions = entry
				? [
						{ label: 'Continue', primary: true, run: () => void this.resume(playlistId) },
						{ label: 'Undo', run: () => void this.undoInterrupted(playlistId) }
					]
				: [];
			this.app.notifications.notify({
				severity: stopped ? 'info' : 'error',
				title: stopped ? `Stopped reordering "${playlist.name}"` : `Reordering "${playlist.name}" failed`,
				message: `${stopped ? '' : `${nativeErrorMessage(error)}. `}Every song is still in the playlist.${entry ? ' Continue to finish the new order, or undo to go back to the order before.' : ''}`,
				source: 'Spotify',
				actions,
				timeout: 0
			});
			return false;
		} finally {
			const { [playlistId]: _done, ...rest } = this.operations;
			this.operations = rest;
		}
	}

	/**
	 * Shuffles a whole playlist on Spotify, every order equally likely, so it
	 * can be played in order (Spotify's own shuffle favors some songs on
	 * large playlists). With `play`, starts playing it afterwards.
	 */
	async shuffle(playlistId: string, play = false): Promise<boolean> {
		const playlist = this.playlist(playlistId);
		if (!playlist) return false;
		let keys: string[];
		try {
			const { items } = await listItems(playlist.account, playlistId);
			keys = shuffleOrder(items).map((i) => i.key);
		} catch (error) {
			this.app.notifications.error(`Could not read "${playlist.name}"`, nativeErrorMessage(error));
			return false;
		}
		const ok = await this.apply(playlistId, keys, 'Shuffle');
		if (ok && play) await this.play(playlistId);
		return ok;
	}

	cancel(playlistId: string) {
		this.operations[playlistId]?.controller.abort();
	}

	/** Goes back to a saved order (the current order is saved too, so this can be undone). */
	async restore(playlistId: string, order: SavedOrder): Promise<boolean> {
		return this.apply(playlistId, keysOf(order.uris), `Restore the order of ${new Date(order.at).toLocaleString(locale())}`);
	}

	async #journal(change: (entries: JournalEntry[]) => JournalEntry[]) {
		this.#journalDoc.update((d) => {
			d.entries = change(d.entries);
		});
		await this.#journalDoc.flush();
	}

	interrupted(playlistId: string): JournalEntry | undefined {
		return this.#journalDoc.value.entries.find((e) => e.playlist === playlistId);
	}

	/** Finishes an interrupted reorder. */
	async resume(playlistId: string): Promise<boolean> {
		const entry = this.interrupted(playlistId);
		if (!entry) return false;
		if (!this.playlist(playlistId)) await this.refresh();
		return this.apply(playlistId, entry.desired, entry.label);
	}

	/** Goes back to the order from before an interrupted reorder. */
	async undoInterrupted(playlistId: string): Promise<boolean> {
		const entry = this.interrupted(playlistId);
		if (!entry) return false;
		if (!this.playlist(playlistId)) await this.refresh();
		return this.apply(playlistId, keysOf(entry.original), `Undo ${entry.label.toLowerCase()}`);
	}

	async dismissInterrupted(playlistId: string) {
		await this.#journal((entries) => entries.filter((e) => e.playlist !== playlistId));
	}

	/** At launch: reorders that did not finish last time. */
	async #offerInterrupted() {
		for (const entry of this.#journalDoc.value.entries) {
			this.app.notifications.notify({
				severity: 'warning',
				title: `Reordering "${entry.name}" did not finish`,
				message: `"${entry.label}" was cut short ${new Date(entry.startedAt).toLocaleString(locale())}. Every song is still in the playlist, partly in the new order.`,
				source: 'Spotify',
				timeout: 0,
				actions: [
					{ label: 'Continue', primary: true, run: () => void this.resume(entry.playlist) },
					{ label: 'Undo', run: () => void this.undoInterrupted(entry.playlist) },
					{ label: 'Leave as it is', run: () => void this.dismissInterrupted(entry.playlist) }
				]
			});
		}
	}

	#updateSnapshot(playlistId: string, snapshot: string, total: number) {
		this.playlists = this.playlists.map((p) => (p.id === playlistId ? { ...p, snapshot, total } : p));
	}

	/** Songs removed elsewhere during a reorder: offered back (adding never removes anything). */
	#reportMissing(playlist: LibraryPlaylist, uris: string[]) {
		const addable = uris.filter((u) => u.startsWith('spotify:track:') || u.startsWith('spotify:episode:'));
		this.app.notifications.notify({
			severity: 'warning',
			title: `${uris.length} song${uris.length === 1 ? ' is' : 's are'} no longer in "${playlist.name}"`,
			message: 'They were removed outside CreaCore while it was reordering (CreaCore itself never removes songs).',
			source: 'Spotify',
			timeout: 0,
			actions: addable.length ? [{ label: 'Add them back', primary: true, run: () => void this.addBack(playlist.id, addable) }] : []
		});
	}

	/** Adds songs back at the end of a playlist. */
	async addBack(playlistId: string, uris: string[]): Promise<void> {
		const playlist = this.playlist(playlistId);
		if (!playlist) return;
		try {
			for (let i = 0; i < uris.length; i += 100) await this.backend.add(playlist.account, playlistId, uris.slice(i, i + 100));
			this.app.notifications.success(`Added ${uris.length} song${uris.length === 1 ? '' : 's'} back to "${playlist.name}"`);
		} catch (error) {
			this.app.notifications.error('Adding the songs back failed', nativeErrorMessage(error));
		}
	}

	/** Songs of a saved order that the playlist no longer has. */
	missingFrom(order: SavedOrder, items: PlaylistItem[]): string[] {
		return missing(order.uris, items.map((i) => i.uri)).filter((u) => u.startsWith('spotify:track:') || u.startsWith('spotify:episode:'));
	}

	// ---- playing -------------------------------------------------------------------------------

	/** Plays a playlist in its order on the active Spotify device, or opens it in Spotify. */
	async play(playlistId: string, position?: number): Promise<void> {
		const playlist = this.playlist(playlistId);
		if (!playlist) return;
		const account = playlist.accounts.find((a) => this.accounts.find((x) => x.id === a)?.product === 'premium') ?? playlist.account;
		const open = () => openExternalUrl(`https://open.spotify.com/playlist/${playlistId}`).catch(() => undefined);
		try {
			let result = await this.backend.play(account, playlistId, position);
			if (result.status === 404) {
				// No active device: use one that is available, else open Spotify.
				const { body } = await this.backend.get(account, 'me/player/devices');
				const device = (body as { devices?: { id: string; is_restricted?: boolean }[] })?.devices?.find((d) => !d.is_restricted);
				if (device) result = await this.backend.play(account, playlistId, position, device.id);
			}
			if (result.status >= 200 && result.status < 300) return;
			if (result.status === 403) this.app.notifications.info('Playing from CreaCore needs Spotify Premium', 'The playlist opens in Spotify instead.');
			else if (result.status === 404) this.app.notifications.info('No Spotify device is on', 'Open Spotify on a computer or phone first. The playlist opens in Spotify now.');
			await open();
		} catch (error) {
			this.app.notifications.error('Could not play', nativeErrorMessage(error));
		}
	}

	async pause(playlistId: string): Promise<void> {
		const playlist = this.playlist(playlistId);
		if (playlist) await this.backend.pause(playlist.account).catch(() => undefined);
	}

	dispose() {
		for (const op of Object.values(this.operations)) op.controller.abort();
		void this.#accountsDoc.flush();
		void this.#libraryDoc.flush();
		void this.#journalDoc.flush();
	}
}

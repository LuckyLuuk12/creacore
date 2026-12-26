/**
 * Talking to Spotify. In the desktop app every request goes through the
 * native side, which holds the tokens; the webview never sees them. The
 * web version talks to Spotify itself (web-backend.ts). The browser
 * preview (and the tests) use a small in-memory library instead.
 */
import { isTauri } from '#lib/core/platform/platform.ts';
import { withKeys, type PlaylistItem } from './arrange';
import { createWebBackend } from './web-backend';

export interface SpotifyAccount {
	id: string;
	name: string;
	product?: string | null;
	image?: string | null;
}

export interface Playlist {
	id: string;
	name: string;
	description: string;
	owner: { id: string; name: string };
	collaborative: boolean;
	public: boolean | null;
	total: number;
	image?: string;
	snapshot: string;
}

export interface Backend {
	readonly demo: boolean;
	info(): Promise<{ redirectUri: string; builtInClientId: string | null }>;
	signIn(clientId: string | undefined): Promise<SpotifyAccount>;
	cancelSignIn(): Promise<void>;
	signOut(account: string): Promise<void>;
	get(account: string, path: string): Promise<{ status: number; body: unknown }>;
	move(account: string, playlist: string, start: number, before: number, length: number, snapshot?: string): Promise<string>;
	add(account: string, playlist: string, uris: string[], position?: number): Promise<string>;
	play(account: string, playlist: string, position?: number, device?: string): Promise<{ status: number; body: unknown }>;
	pause(account: string): Promise<void>;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<T>(command, args);
}

const nativeBackend: Backend = {
	demo: false,
	info: () => invoke('spotify_info'),
	signIn: (clientId) => invoke('spotify_sign_in', { clientId: clientId ?? null }),
	cancelSignIn: () => invoke('spotify_cancel_sign_in'),
	signOut: (account) => invoke('spotify_sign_out', { account }),
	get: (account, path) => invoke('spotify_get', { account, path }),
	move: (account, playlist, start, before, length, snapshot) => invoke('spotify_move', { account, playlist, start, before, length, snapshot: snapshot ?? null }),
	add: (account, playlist, uris, position) => invoke('spotify_add', { account, playlist, uris, position: position ?? null }),
	play: (account, playlist, position, device) => invoke('spotify_play', { account, playlist, position: position ?? null, device: device ?? null }),
	pause: (account) => invoke('spotify_pause', { account })
};

let backend: Backend | undefined;

/** Replaces the backend (tests). */
export function useBackend(next: Backend): void {
	backend = next;
}

export function spotifyBackend(): Backend {
	backend ??= isTauri() ? nativeBackend : import.meta.env.VITE_TARGET === 'web' ? createWebBackend() : createDemoBackend();
	return backend;
}

export class SpotifyError extends Error {
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
	}
}

/** A GET that must succeed. */
export async function read<T>(account: string, path: string): Promise<T> {
	const { status, body } = await spotifyBackend().get(account, path);
	if (status >= 200 && status < 300) return body as T;
	const message = (body as { error?: { message?: string } } | null)?.error?.message ?? `Spotify answered ${status}`;
	throw new SpotifyError(message, status);
}

// ---- reading playlists ------------------------------------------------------------------

interface RawPlaylist {
	id: string;
	name: string;
	description?: string;
	owner?: { id: string; display_name?: string | null };
	collaborative?: boolean;
	public?: boolean | null;
	tracks?: { total: number };
	items?: { total: number };
	images?: { url: string }[] | null;
	snapshot_id: string;
}

const playlistOf = (p: RawPlaylist): Playlist => ({
	id: p.id,
	name: p.name,
	description: p.description ?? '',
	owner: { id: p.owner?.id ?? '', name: p.owner?.display_name ?? p.owner?.id ?? '' },
	collaborative: !!p.collaborative,
	public: p.public ?? null,
	total: p.tracks?.total ?? p.items?.total ?? 0,
	image: p.images?.at(-1)?.url ?? p.images?.[0]?.url,
	snapshot: p.snapshot_id
});

/** All playlists in the account's library (made or followed). */
export async function listPlaylists(account: string): Promise<Playlist[]> {
	const out: Playlist[] = [];
	for (let offset = 0; offset < 10_000; offset += 50) {
		const page = await read<{ items: (RawPlaylist | null)[]; next: string | null }>(account, `me/playlists?limit=50&offset=${offset}`);
		for (const p of page.items) if (p) out.push(playlistOf(p));
		if (!page.next) break;
	}
	return out;
}

/**
 * A GET with a `fields` filter, again without it if Spotify rejects the
 * filter (field names changed in 2026: `tracks` became `items`, `track`
 * became `item`).
 */
async function readFiltered<T>(account: string, path: string, fields: string): Promise<T> {
	try {
		return await read<T>(account, `${path}${path.includes('?') ? '&' : '?'}fields=${fields}`);
	} catch (error) {
		if (error instanceof SpotifyError && error.status === 400) return read<T>(account, path);
		throw error;
	}
}

export async function getPlaylist(account: string, id: string): Promise<Playlist> {
	return playlistOf(await readFiltered<RawPlaylist>(account, `playlists/${id}`, 'id,name,description,owner(id,display_name),collaborative,public,items(total),tracks(total),images,snapshot_id'));
}

interface RawItem {
	added_at?: string | null;
	added_by?: { id?: string } | null;
	is_local?: boolean;
	track?: RawTrack | null;
	item?: RawTrack | null;
}

interface RawTrack {
	id?: string | null;
	uri?: string | null;
	name?: string;
	type?: string;
	duration_ms?: number;
	explicit?: boolean;
	popularity?: number;
	disc_number?: number;
	track_number?: number;
	artists?: { id?: string | null; name: string }[];
	album?: { id?: string | null; name?: string; release_date?: string; album_type?: string; images?: { url: string }[] };
	show?: { name?: string; id?: string };
	release_date?: string;
	images?: { url: string }[];
}

export function itemOf(raw: RawItem): Omit<PlaylistItem, 'key'> {
	const t = raw.item ?? raw.track ?? null;
	const type: PlaylistItem['type'] = raw.is_local ? 'local' : !t || !t.uri ? 'unavailable' : t.type === 'episode' ? 'episode' : 'track';
	return {
		uri: t?.uri ?? null,
		id: t?.id ?? null,
		type,
		name: t?.name ?? '(unavailable)',
		artists: t?.artists?.length ? t.artists.map((a) => ({ id: a.id ?? null, name: a.name })) : t?.show?.name ? [{ id: null, name: t.show.name }] : [],
		album: {
			id: t?.album?.id ?? null,
			name: t?.album?.name ?? t?.show?.name ?? '',
			releaseDate: t?.album?.release_date ?? t?.release_date ?? '',
			type: t?.album?.album_type ?? (type === 'episode' ? 'episode' : ''),
			image: (t?.album?.images ?? t?.images)?.at(-1)?.url
		},
		durationMs: t?.duration_ms ?? 0,
		addedAt: raw.added_at ?? '',
		addedBy: raw.added_by?.id ?? '',
		popularity: typeof t?.popularity === 'number' ? t.popularity : null,
		explicit: !!t?.explicit,
		discNumber: t?.disc_number ?? 1,
		trackNumber: t?.track_number ?? 0
	};
}

const SONG_FIELDS = '(id,uri,name,type,duration_ms,explicit,popularity,disc_number,track_number,artists(id,name),album(id,name,release_date,album_type,images),show(name),release_date,images)';
const ITEM_FIELDS = (key: 'item' | 'track') => `items(added_at,added_by(id),is_local,${key}${SONG_FIELDS}),next,total`;

export const UNREADABLE =
	'Spotify does not let apps read the songs of this playlist. Since 2026 apps can only read playlists the signed-in account owns or collaborates on; to use one you follow, copy it into a playlist of your own in Spotify first.';

/** Every item of a playlist in its current order, with keys, and the snapshot it was read from. */
export async function listItems(account: string, id: string, onProgress?: (done: number, total: number) => void): Promise<{ items: PlaylistItem[]; snapshot: string }> {
	const before = await getPlaylist(account, id);
	const raw: Omit<PlaylistItem, 'key'>[] = [];
	// Since February 2026 this is `items` (each entry's song under `item`); older API versions only know `tracks`.
	let segment: 'items' | 'tracks' = 'items';
	for (let offset = 0; ; offset += 100) {
		let page: { items: RawItem[]; next: string | null; total: number };
		try {
			page = await readFiltered(account, `playlists/${id}/${segment}?limit=100&offset=${offset}&additional_types=track,episode`, ITEM_FIELDS(segment === 'items' ? 'item' : 'track'));
		} catch (error) {
			if (error instanceof SpotifyError && error.status === 404 && segment === 'items' && offset === 0) {
				segment = 'tracks';
				offset -= 100;
				continue;
			}
			if (error instanceof SpotifyError && error.status === 403) throw new SpotifyError(UNREADABLE, 403);
			throw error;
		}
		raw.push(...page.items.map(itemOf));
		onProgress?.(raw.length, page.total);
		if (!page.next || !page.items.length) break;
	}
	return { items: withKeys(raw), snapshot: before.snapshot };
}

/**
 * Genres of artists, by artist ID. Spotify removed the request for many
 * artists at once in 2026, so when it is refused each artist is read on its
 * own (a few at a time).
 */
export async function artistGenres(account: string, ids: string[], known: Map<string, string[]>, onProgress?: (done: number, total: number) => void): Promise<Map<string, string[]>> {
	const wanted = [...new Set(ids)].filter((id) => !known.has(id));
	let batch = !batchUnavailable;
	for (let i = 0; batch && i < wanted.length; i += 50) {
		const chunk = wanted.slice(i, i + 50);
		try {
			const page = await read<{ artists: ({ id: string; genres?: string[] } | null)[] }>(account, `artists?ids=${chunk.join(',')}`);
			for (const a of page.artists) if (a) known.set(a.id, a.genres ?? []);
			for (const id of chunk) if (!known.has(id)) known.set(id, []);
			onProgress?.(Math.min(i + 50, wanted.length), wanted.length);
		} catch (error) {
			if (!(error instanceof SpotifyError) || ![400, 403, 404, 410].includes(error.status)) throw error;
			batch = false;
			batchUnavailable = true;
		}
	}
	const left = wanted.filter((id) => !known.has(id));
	let next = 0;
	let done = 0;
	const worker = async () => {
		while (next < left.length) {
			const id = left[next++]!;
			try {
				known.set(id, (await read<{ genres?: string[] }>(account, `artists/${id}`)).genres ?? []);
			} catch (error) {
				if (!(error instanceof SpotifyError) || error.status === 429) throw error;
				known.set(id, []);
			}
			onProgress?.(++done, left.length);
		}
	};
	await Promise.all(Array.from({ length: Math.min(4, left.length) }, worker));
	return known;
}

let batchUnavailable = false;

/**
 * Audio features (tempo, energy, ...) by track ID. Spotify no longer gives
 * them to apps registered since late 2024: then this throws a SpotifyError
 * with status 403.
 */
export async function audioFeatures(account: string, ids: string[], known: Map<string, Record<string, number>>): Promise<Map<string, Record<string, number>>> {
	const wanted = [...new Set(ids)].filter((id) => !known.has(id));
	for (let i = 0; i < wanted.length; i += 100) {
		const chunk = wanted.slice(i, i + 100);
		const page = await read<{ audio_features: (Record<string, number> & { id: string } | null)[] }>(account, `audio-features?ids=${chunk.join(',')}`);
		for (const f of page.audio_features) if (f) known.set(f.id, f);
	}
	return known;
}

// ---- the demo library (browser preview and tests) ----------------------------------------------

const DEMO_ARTISTS = [
	{ id: 'a1', name: 'Northern Lights', genres: ['synthpop', 'indie pop'] },
	{ id: 'a2', name: 'The Paper Boats', genres: ['indie rock', 'indie pop'] },
	{ id: 'a3', name: 'Mina Sol', genres: ['latin pop', 'reggaeton'] },
	{ id: 'a4', name: 'Low Tide Trio', genres: ['jazz', 'cool jazz'] },
	{ id: 'a5', name: 'Granite', genres: ['hard rock'] },
	{ id: 'a6', name: 'Ada & The Machines', genres: ['synthpop', 'electropop'] }
];
const WORDS = ['Neon', 'River', 'Midnight', 'Paper', 'Golden', 'Silent', 'Electric', 'Summer', 'Glass', 'Velvet', 'Echo', 'Wild', 'Blue', 'Static', 'Ocean', 'Fire'];
const NOUNS = ['Heart', 'City', 'Dreams', 'Road', 'Signal', 'Garden', 'Waves', 'Sky', 'Light', 'Season', 'Lines', 'Storm'];

export function createDemoBackend(seed = 7): Backend {
	let state = seed;
	const rand = (n: number) => {
		state = (state * 1103515245 + 12345) % 2147483648;
		return Math.floor(state / 65536) % n;
	};
	const tracks = Array.from({ length: 140 }, (_, i) => {
		const artist = DEMO_ARTISTS[rand(DEMO_ARTISTS.length)]!;
		const year = 1965 + rand(60);
		return {
			id: `t${i}`,
			uri: `spotify:track:t${i}`,
			name: `${WORDS[rand(WORDS.length)]} ${NOUNS[rand(NOUNS.length)]}`,
			type: 'track',
			duration_ms: 120_000 + rand(240_000),
			explicit: rand(6) === 0,
			popularity: rand(100),
			disc_number: 1,
			track_number: 1 + rand(12),
			artists: [{ id: artist.id, name: artist.name }],
			album: { id: `al${i % 30}`, name: `${WORDS[(i * 7) % WORDS.length]} ${year}`, release_date: `${year}-0${1 + rand(9)}-1${rand(9)}`, album_type: rand(4) ? 'album' : 'single', images: [] }
		};
	});
	const added = (i: number) => new Date(Date.UTC(2021, 0, 1) + i * 86_400_000 * 3).toISOString();
	const me = { id: 'demo-listener', display_name: 'Demo Listener', product: 'premium', images: [] };
	const playlists = [
		{ id: 'demoRoadTrip', name: 'Road Trip', owner: me, items: tracks.slice(0, 60) },
		{ id: 'demoFocus', name: 'Focus', owner: me, items: tracks.slice(50, 95) },
		{ id: 'demoParty', name: 'Party Mix', owner: me, items: [...tracks.slice(90, 140), tracks[3]!, tracks[3]!] },
		{ id: 'demoFollowed', name: 'Jazz Classics (followed)', owner: { id: 'someone', display_name: 'Someone Else' }, items: tracks.filter((t) => t.artists[0]!.id === 'a4') }
	].map((p) => ({ ...p, snapshot: 1, entries: p.items.map((t, i) => ({ added_at: added(i), added_by: { id: p.owner.id }, is_local: false, track: t })) }));
	const find = (id: string) => playlists.find((p) => p.id === id);
	const raw = (p: (typeof playlists)[number]) => ({ id: p.id, name: p.name, description: '', owner: p.owner, collaborative: false, public: false, tracks: { total: p.entries.length }, images: [], snapshot_id: `snap${p.snapshot}` });
	const ok = (body: unknown) => ({ status: 200, body });
	const delay = () => new Promise((r) => setTimeout(r, 15));

	return {
		demo: true,
		info: async () => ({ redirectUri: 'http://127.0.0.1:43821/callback', builtInClientId: 'demo' }),
		signIn: async () => ({ id: me.id, name: me.display_name, product: me.product, image: null }),
		cancelSignIn: async () => undefined,
		signOut: async () => undefined,
		async get(_account, path) {
			await delay();
			const [route, query = ''] = path.split('?');
			const params = new URLSearchParams(query);
			const offset = Number(params.get('offset') ?? 0);
			const limit = Number(params.get('limit') ?? 100);
			const parts = route!.split('/');
			if (route === 'me') return ok(me);
			if (route === 'me/playlists') return ok({ items: playlists.slice(offset, offset + limit).map(raw), next: offset + limit < playlists.length ? 'more' : null, total: playlists.length });
			if (route === 'me/player/devices') return ok({ devices: [{ id: 'dev1', name: 'Demo speaker', is_active: true }] });
			if (parts[0] === 'playlists' && parts.length === 2) {
				const p = find(parts[1]!);
				return p ? ok(raw(p)) : { status: 404, body: { error: { message: 'Not found' } } };
			}
			// As the Web API since February 2026: `/tracks` and batch artist reads are gone, songs are under `item`,
			// only playlists the account owns (or collaborates on) can be read, and there is no popularity.
			const forbidden = { status: 403, body: { error: { status: 403, message: 'Forbidden' } } };
			if (parts[0] === 'playlists' && parts[2] === 'tracks') return forbidden;
			if (parts[0] === 'playlists' && parts[2] === 'items') {
				const p = find(parts[1]!);
				if (!p) return { status: 404, body: { error: { message: 'Not found' } } };
				if (p.owner.id !== me.id) return forbidden;
				const page = p.entries.slice(offset, offset + limit).map(({ track, ...rest }) => ({ ...rest, item: { ...track, popularity: undefined } }));
				return ok({ items: page, next: offset + limit < p.entries.length ? 'more' : null, total: p.entries.length });
			}
			if (route === 'artists') return forbidden;
			if (parts[0] === 'artists' && parts.length === 2) {
				const artist = DEMO_ARTISTS.find((a) => a.id === parts[1]);
				return artist ? ok(artist) : { status: 404, body: { error: { message: 'Not found' } } };
			}
			if (route === 'audio-features') return { status: 403, body: { error: { message: 'Forbidden' } } };
			return { status: 404, body: { error: { message: 'Not found' } } };
		},
		async move(_account, playlist, start, before, length) {
			await delay();
			const p = find(playlist);
			if (!p) throw new Error('Not found');
			if (start < 0 || length < 1 || start + length > p.entries.length || before > p.entries.length) throw new Error('Index out of bounds');
			const moved = p.entries.splice(start, length);
			p.entries.splice(before > start ? before - length : before, 0, ...moved);
			p.snapshot++;
			return `snap${p.snapshot}`;
		},
		async add(_account, playlist, uris, position) {
			const p = find(playlist);
			if (!p) throw new Error('Not found');
			const entries = uris.map((uri) => ({ added_at: new Date().toISOString(), added_by: { id: me.id }, is_local: false, track: tracks.find((t) => t.uri === uri)! }));
			p.entries.splice(position ?? p.entries.length, 0, ...entries);
			p.snapshot++;
			return `snap${p.snapshot}`;
		},
		play: async () => ({ status: 204, body: null }),
		pause: async () => undefined
	};
}

/**
 * New orders for a playlist: shuffles, sorts and groupings, and the moves
 * that turn one order into another. Pure functions, no Spotify calls.
 *
 * Items are identified by a key, `<uri>#<n>` (the n-th time that URI is in
 * the playlist), so a song that is in a playlist twice stays two items.
 */

export interface PlaylistItem {
	key: string;
	/** `spotify:track:...`, `spotify:episode:...` or `spotify:local:...`; null when Spotify gives none. */
	uri: string | null;
	id: string | null;
	type: 'track' | 'episode' | 'local' | 'unavailable';
	name: string;
	artists: { id: string | null; name: string }[];
	album: { id: string | null; name: string; releaseDate: string; type: string; image?: string };
	durationMs: number;
	addedAt: string;
	addedBy: string;
	popularity: number | null;
	explicit: boolean;
	discNumber: number;
	trackNumber: number;
}

/** Gives the items of one order their keys. */
export function withKeys<T extends { uri: string | null }>(items: T[]): (T & { key: string })[] {
	const seen = new Map<string, number>();
	return items.map((item) => {
		const base = item.uri ?? 'none';
		const n = seen.get(base) ?? 0;
		seen.set(base, n + 1);
		return { ...item, key: `${base}#${n}` };
	});
}

/** Keys of an order of URIs. */
export function keysOf(uris: (string | null)[]): string[] {
	return withKeys(uris.map((uri) => ({ uri }))).map((i) => i.key);
}

/**
 * The same order with duplicates numbered by position. Copies of a song are
 * interchangeable, and after any move the first copy is `#0` again, so an
 * order is only reachable in this form.
 */
export function canonical(keys: string[]): string[] {
	return keysOf(keys.map((k) => k.slice(0, k.lastIndexOf('#'))));
}

/** Extra facts about items that need further requests (genres, audio features). */
export interface Extras {
	/** Genres by artist ID. */
	genres?: Map<string, string[]>;
	/** Audio features by track ID. */
	features?: Map<string, Record<string, number>>;
}

export type Property =
	| 'title'
	| 'artist'
	| 'album'
	| 'added'
	| 'addedBy'
	| 'releaseDate'
	| 'duration'
	| 'popularity'
	| 'explicit'
	| 'albumType'
	| 'trackNumber'
	| 'genre'
	| 'decade'
	| 'tempo'
	| 'energy'
	| 'danceability'
	| 'valence'
	| 'acousticness'
	| 'key';

export interface PropertyInfo {
	label: string;
	/** Can it group items (few distinct values)? */
	groups: boolean;
	/** Needs genres or audio features fetched first. */
	needs?: 'genres' | 'features';
}

export const PROPERTIES: Record<Property, PropertyInfo> = {
	title: { label: 'Title', groups: false },
	artist: { label: 'Artist', groups: true },
	album: { label: 'Album', groups: true },
	added: { label: 'Date added', groups: false },
	addedBy: { label: 'Added by', groups: true },
	releaseDate: { label: 'Release date', groups: false },
	duration: { label: 'Duration', groups: false },
	popularity: { label: 'Popularity', groups: false },
	explicit: { label: 'Explicit', groups: true },
	albumType: { label: 'Album type', groups: true },
	trackNumber: { label: 'Track number', groups: false },
	genre: { label: 'Genre', groups: true, needs: 'genres' },
	decade: { label: 'Decade', groups: true },
	tempo: { label: 'Tempo', groups: false, needs: 'features' },
	energy: { label: 'Energy', groups: false, needs: 'features' },
	danceability: { label: 'Danceability', groups: false, needs: 'features' },
	valence: { label: 'Mood (valence)', groups: false, needs: 'features' },
	acousticness: { label: 'Acousticness', groups: false, needs: 'features' },
	key: { label: 'Musical key', groups: true, needs: 'features' }
};

const KEYS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/**
 * For each item, the genre of its artists that is most common in the whole
 * playlist: that way songs gather in a few large groups instead of many
 * groups of one.
 */
export function genreOf(items: PlaylistItem[], genres: Map<string, string[]>): Map<string, string> {
	const counts = new Map<string, number>();
	const per = items.map((item) => [...new Set(item.artists.flatMap((a) => (a.id ? (genres.get(a.id) ?? []) : [])))]);
	for (const list of per) for (const g of list) counts.set(g, (counts.get(g) ?? 0) + 1);
	const out = new Map<string, string>();
	items.forEach((item, i) => {
		const list = per[i]!;
		const best = list.sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b))[0];
		out.set(item.key, best ?? '');
	});
	return out;
}

/** The value of a property of an item, for sorting (numbers or text) and grouping (as text). */
export function valueOf(item: PlaylistItem, property: Property, extras: Extras, genre?: Map<string, string>): string | number {
	const feature = (name: string) => (item.id ? (extras.features?.get(item.id)?.[name] ?? -1) : -1);
	switch (property) {
		case 'title':
			return item.name;
		case 'artist':
			return item.artists.map((a) => a.name).join(', ');
		case 'album':
			return item.album.name;
		case 'added':
			return item.addedAt;
		case 'addedBy':
			return item.addedBy;
		case 'releaseDate':
			return item.album.releaseDate;
		case 'duration':
			return item.durationMs;
		case 'popularity':
			return item.popularity ?? -1;
		case 'explicit':
			return item.explicit ? 'Explicit' : 'Clean';
		case 'albumType':
			return item.album.type;
		case 'trackNumber':
			return item.discNumber * 1000 + item.trackNumber;
		case 'genre':
			return genre?.get(item.key) ?? '';
		case 'decade': {
			const year = Number(item.album.releaseDate.slice(0, 4));
			return year ? `${Math.floor(year / 10) * 10}s` : '';
		}
		case 'key': {
			const k = feature('key');
			return k >= 0 ? `${KEYS[k]}${feature('mode') === 0 ? ' minor' : ' major'}` : '';
		}
		default:
			return feature(property);
	}
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const isEmpty = (v: string | number) => v === '' || v === -1;

function compareValues(a: string | number, b: string | number): number {
	// Empty values go last whichever the direction.
	const emptyA = isEmpty(a);
	const emptyB = isEmpty(b);
	if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
	return typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));
}

/** Ties are broken as Spotify does: by artist, album, disc and track number. */
const TIE_BREAKERS: Property[] = ['artist', 'album', 'trackNumber', 'title'];

export interface Arrangement {
	mode: 'shuffle' | 'sort' | 'reverse';
	/** For `sort`. */
	by?: Property;
	/** 1 ascending, -1 descending. */
	direction?: 1 | -1;
	/** Items with the same value stay together; groups come in order of their name, size, or at random. */
	groupBy?: Property;
	groupOrder?: 'name' | 'size' | 'random';
}

/** A random number in [0, n) from the browser's cryptographic generator, without bias. */
export function randomBelow(n: number, random: (n: number) => number = cryptoRandom): number {
	return random(n);
}

function cryptoRandom(n: number): number {
	if (n <= 1) return 0;
	const limit = Math.floor(0x100000000 / n) * n;
	const buffer = new Uint32Array(1);
	for (;;) {
		crypto.getRandomValues(buffer);
		if (buffer[0]! < limit) return buffer[0]! % n;
	}
}

/** Fisher-Yates: every order equally likely. */
export function shuffle<T>(items: T[], random: (n: number) => number = cryptoRandom): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = random(i + 1);
		[out[i], out[j]] = [out[j]!, out[i]!];
	}
	return out;
}

/** A new order of the items. */
export function arrange(items: PlaylistItem[], arrangement: Arrangement, extras: Extras = {}, random: (n: number) => number = cryptoRandom): PlaylistItem[] {
	const genre = extras.genres && (arrangement.by === 'genre' || arrangement.groupBy === 'genre') ? genreOf(items, extras.genres) : undefined;
	const value = (item: PlaylistItem, p: Property) => valueOf(item, p, extras, genre);
	const order = (list: PlaylistItem[]): PlaylistItem[] => {
		if (arrangement.mode === 'shuffle') return shuffle(list, random);
		if (arrangement.mode === 'reverse') return [...list].reverse();
		const by = arrangement.by ?? 'title';
		const direction = arrangement.direction ?? 1;
		const position = new Map(list.map((item, i) => [item.key, i]));
		return [...list].sort((a, b) => {
			const va = value(a, by);
			const vb = value(b, by);
			const primary = compareValues(va, vb);
			if (primary) return isEmpty(va) || isEmpty(vb) ? primary : primary * direction;
			for (const tie of TIE_BREAKERS) {
				if (tie === by) continue;
				const t = compareValues(value(a, tie), value(b, tie));
				if (t) return t;
			}
			return position.get(a.key)! - position.get(b.key)!;
		});
	};
	if (!arrangement.groupBy) return order(items);

	const groups = new Map<string, PlaylistItem[]>();
	for (const item of items) {
		const name = String(value(item, arrangement.groupBy));
		groups.set(name, [...(groups.get(name) ?? []), item]);
	}
	let names = [...groups.keys()];
	const groupOrder = arrangement.groupOrder ?? 'name';
	if (groupOrder === 'random') names = shuffle(names, random);
	else if (groupOrder === 'size') names.sort((a, b) => groups.get(b)!.length - groups.get(a)!.length || collator.compare(a, b));
	else names.sort((a, b) => (a === '') !== (b === '') ? (a === '' ? 1 : -1) : collator.compare(a, b));
	return names.flatMap((name) => order(groups.get(name)!));
}

/** The group name of each item, when the order groups items (to show group headers). */
export function groupNames(items: PlaylistItem[], groupBy: Property, extras: Extras): Map<string, string> {
	const genre = extras.genres && groupBy === 'genre' ? genreOf(items, extras.genres) : undefined;
	return new Map(items.map((item) => [item.key, String(valueOf(item, groupBy, extras, genre))]));
}

// ---- moves ------------------------------------------------------------------------------

/** Spotify's reorder request: move `length` items starting at `start` to before `before` (positions before the move). */
export interface Move {
	start: number;
	before: number;
	length: number;
}

/** Applies a move to a list, as Spotify does. */
export function applyMove<T>(list: T[], move: Move): T[] {
	const out = [...list];
	const moved = out.splice(move.start, move.length);
	const at = move.before > move.start ? move.before - move.length : move.before;
	out.splice(at, 0, ...moved);
	return out;
}

/**
 * The moves that turn `current` into `target` (both lists of the same keys).
 * Position by position, the item that belongs there is moved in, together
 * with the items that already follow it in the right order, so an order
 * that is mostly right takes few moves.
 */
export function planMoves(current: string[], target: string[]): Move[] {
	const list = [...current];
	const moves: Move[] = [];
	const n = list.length;
	for (let i = 0; i < n; i++) {
		if (list[i] === target[i]) continue;
		const j = list.indexOf(target[i]!, i + 1);
		if (j < 0) throw new Error(`"${target[i]}" is not in the playlist`);
		let length = 1;
		while (j + length < n && i + length < n && list[j + length] === target[i + length]) length++;
		const move = { start: j, before: i, length };
		moves.push(move);
		list.splice(i, 0, ...list.splice(j, length));
	}
	return moves;
}

/**
 * The order to aim for when the playlist changed since `desired` was made:
 * the items still there in the desired order, then items added since, in
 * their current order. Items that left are not brought back here.
 */
export function rebase(current: string[], desired: string[]): string[] {
	const present = new Set(current);
	const wanted = desired.filter((k) => present.has(k));
	const inWanted = new Set(wanted);
	return [...wanted, ...current.filter((k) => !inWanted.has(k))];
}

/** URIs in `before` that are not in `after` (counting duplicates). */
export function missing(before: (string | null)[], after: (string | null)[]): string[] {
	const counts = new Map<string, number>();
	for (const uri of after) if (uri) counts.set(uri, (counts.get(uri) ?? 0) + 1);
	const out: string[] = [];
	for (const uri of before) {
		if (!uri) continue;
		const n = counts.get(uri) ?? 0;
		if (n > 0) counts.set(uri, n - 1);
		else out.push(uri);
	}
	return out;
}

import { describe, expect, it } from 'vitest';
import { applyMove, arrange, canonical, keysOf, missing, planMoves, rebase, shuffle, withKeys, type PlaylistItem } from './arrange';
import { createDemoBackend, itemOf, listItems, useBackend } from './api';
import { reorder, ReorderCancelled } from './reorder';

const item = (uri: string, name: string, artist: string, extra: Partial<PlaylistItem> = {}): Omit<PlaylistItem, 'key'> => ({
	uri,
	id: uri.split(':').pop()!,
	type: 'track',
	name,
	artists: [{ id: artist, name: artist }],
	album: { id: null, name: `${artist} album`, releaseDate: '2000-01-01', type: 'album' },
	durationMs: 1000,
	addedAt: '2020-01-01T00:00:00Z',
	addedBy: 'me',
	popularity: 50,
	explicit: false,
	discNumber: 1,
	trackNumber: 1,
	...extra
});

describe('Spotify playlist orders', () => {
	it('keeps duplicates apart', () => {
		expect(keysOf(['a', 'b', 'a', null])).toEqual(['a#0', 'b#0', 'a#1', 'none#0']);
	});

	it('plans moves that reach any order', () => {
		let seed = 3;
		const random = (n: number) => {
			seed = (seed * 48271) % 2147483647;
			return seed % n;
		};
		for (let round = 0; round < 200; round++) {
			const n = 1 + random(40);
			const current = Array.from({ length: n }, (_, i) => `k${i}`);
			const target = shuffle(current, random);
			const moves = planMoves(current, target);
			const result = moves.reduce((list, move) => applyMove(list, move), current);
			expect(result).toEqual(target);
			expect(moves.length).toBeLessThanOrEqual(Math.max(0, n - 1));
		}
	});

	it('moves runs together', () => {
		expect(planMoves(['z', 'a', 'b', 'c'], ['a', 'b', 'c', 'z'])).toEqual([{ start: 1, before: 0, length: 3 }]);
		expect(planMoves(['a', 'b'], ['a', 'b'])).toEqual([]);
	});

	it('respects songs added or removed meanwhile', () => {
		expect(rebase(['b', 'x', 'a'], ['a', 'b', 'c'])).toEqual(['a', 'b', 'x']);
		expect(missing(['a', 'a', 'b'], ['a', 'b'])).toEqual(['a']);
	});

	it('sorts like Spotify, empty values last', () => {
		const items = withKeys([item('u:1', 'b', 'Zed'), item('u:2', 'a', 'Abe', { popularity: null }), item('u:3', 'c', 'Abe', { trackNumber: 0 })]);
		expect(arrange(items, { mode: 'sort', by: 'title' }).map((i) => i.name)).toEqual(['a', 'b', 'c']);
		expect(arrange(items, { mode: 'sort', by: 'title', direction: -1 }).map((i) => i.name)).toEqual(['c', 'b', 'a']);
		expect(arrange(items, { mode: 'sort', by: 'artist' }).map((i) => i.artists[0]!.name)).toEqual(['Abe', 'Abe', 'Zed']);
		expect(arrange(items, { mode: 'sort', by: 'popularity', direction: -1 }).at(-1)!.name).toBe('a');
	});

	it('groups by genre, the genre the playlist has most', () => {
		const items = withKeys([item('u:1', 'one', 'x'), item('u:2', 'two', 'y'), item('u:3', 'three', 'z')]);
		const genres = new Map([
			['x', ['rock', 'pop']],
			['y', ['pop']],
			['z', ['jazz']]
		]);
		const result = arrange(items, { mode: 'sort', by: 'title', groupBy: 'genre' }, { genres });
		expect(result.map((i) => i.name)).toEqual(['three', 'one', 'two']);
	});

	it('shuffles every song exactly once', () => {
		const items = Array.from({ length: 100 }, (_, i) => i);
		const shuffled = shuffle(items);
		expect([...shuffled].sort((a, b) => a - b)).toEqual(items);
		expect(shuffled).not.toEqual(items);
	});

	it('reads playlist items', () => {
		expect(itemOf({ is_local: true, track: { uri: 'spotify:local:a:b:c:1', name: 'Local' } }).type).toBe('local');
		expect(itemOf({ track: null }).type).toBe('unavailable');
	});

	it('reorders without losing songs, also when stopped or when a move is applied twice', async () => {
		const backend = createDemoBackend();
		useBackend(backend);
		const sorted = (items: PlaylistItem[]) => items.map((i) => i.uri).sort();
		const { items: before } = await listItems('me', 'demoParty');
		const desired = shuffle(before).map((i) => i.key);

		// Stopped after a few moves: every song is still there.
		const controller = new AbortController();
		await expect(
			reorder({ account: 'me', playlist: 'demoParty', desired, signal: controller.signal, onProgress: (p) => p.done >= 5 && controller.abort() })
		).rejects.toBeInstanceOf(ReorderCancelled);
		const { items: halfway } = await listItems('me', 'demoParty');
		expect(sorted(halfway)).toEqual(sorted(before));

		// A move that Spotify applies twice (a retry after a lost answer) is corrected.
		const move = backend.move;
		let doubled = false;
		useBackend({
			...backend,
			move: async (...args) => {
				const snap = await move(...args);
				if (!doubled) {
					doubled = true;
					return move(...args);
				}
				return snap;
			}
		});
		const result = await reorder({ account: 'me', playlist: 'demoParty', desired });
		expect(result.items.map((i) => i.key)).toEqual(canonical(desired));
		expect(result.missing).toEqual([]);
		expect(sorted(result.items)).toEqual(sorted(before));
		expect(result.items.find((i) => i.key === before[0]!.key)!.addedAt).toBe(before[0]!.addedAt);
	});
});

describe('web backend checks', async () => {
	const { isReadablePath, isId } = await import('./web-backend');
	it('allows the same reading paths as the desktop app', () => {
		expect(isReadablePath('me/playlists?limit=50&offset=0')).toBe(true);
		expect(isReadablePath('playlists/37i9dQZF1DXcBWIGoYBM5M/tracks?fields=items(track(id,name)),next&limit=100')).toBe(true);
		expect(isReadablePath('artists?ids=0OdUWJ0sBjDrqHygGUXeCF,1vCWHaC5f2uS3yhpwWbIA6')).toBe(true);
		expect(isReadablePath('artists/0OdUWJ0sBjDrqHygGUXeCF')).toBe(true);
		expect(isReadablePath('me/player/devices')).toBe(true);
		expect(isReadablePath('playlists/x/../../me')).toBe(false);
		expect(isReadablePath('me/player/play')).toBe(false);
		expect(isReadablePath('playlists/abc/followers')).toBe(false);
		expect(isReadablePath('me?x=<script>')).toBe(false);
		expect(isId('37i9dQZF1DXcBWIGoYBM5M')).toBe(true);
		expect(isId('a/b')).toBe(false);
	});
});

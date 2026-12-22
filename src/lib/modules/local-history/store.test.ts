import { beforeEach, describe, expect, it } from 'vitest';
import { VersionStore, type HistoryLimits } from './store';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | undefined) => b && new TextDecoder().decode(b);

let blobs: Map<string, Uint8Array>;
let time: number;
let limits: HistoryLimits;
let store: VersionStore;
beforeEach(() => {
	blobs = new Map();
	time = 1_000_000_000_000;
	limits = { versions: 3, bytes: 1000, days: 30 };
	store = new VersionStore({ read: async (k) => blobs.get(k), write: async (k, b) => void blobs.set(k, b), delete: async (k) => void blobs.delete(k) }, () => limits, () => (time += 1000));
});
const contents = async (path: string) => Promise.all((await store.versions(path)).map(async (v) => text(await store.read(v))));

describe('VersionStore', () => {
	it('keeps versions newest first, skips repeats, and drops the oldest', async () => {
		expect(await store.add('/a', bytes('1'), 'save')).toBe(true);
		expect(await store.add('/a', bytes('1'), 'save')).toBe(false);
		// Started together: they still run one after another.
		await Promise.all(['2', '3', '4'].map((t) => store.add('/a', bytes(t), 'save')));
		expect(await contents('/a')).toEqual(['4', '3', '2']);
		expect([...blobs.keys()].filter((k) => k.startsWith('version-'))).toHaveLength(3);
	});

	it('drops versions by age and size, but never the newest', async () => {
		await store.add('/a', bytes('old'), 'save');
		time += 31 * 24 * 3600 * 1000;
		await store.add('/a', bytes('x'.repeat(5000)), 'save');
		expect((await store.versions('/a')).map((v) => v.size)).toEqual([5000]);
	});

	it('follows a rename and joins with what was there', async () => {
		await store.add('/b', bytes('b'), 'save');
		await store.add('/a', bytes('a'), 'save');
		await store.rename('/a', '/b');
		expect(await contents('/b')).toEqual(['a', 'b']);
		expect(await contents('/a')).toEqual([]);
	});

	it('remembers deleted files until they are put back', async () => {
		await store.add('/a', bytes('a'), 'save');
		await store.add('/a', bytes('a'), 'delete');
		expect((await store.deleted()).map((d) => d.path)).toEqual(['/a']);
		await store.restored('/a');
		expect(await store.deleted()).toEqual([]);
		await store.clear('/a');
		expect([...blobs.keys()]).toEqual(['versions-deleted']);
	});
});

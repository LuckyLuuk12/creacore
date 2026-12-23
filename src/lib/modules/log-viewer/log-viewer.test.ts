import { describe, expect, it } from 'vitest';
import { inRange, isFilter, levelOf, LineIndex, readStamp, stampOf, type Filter } from './lines';

function file(text: string) {
	let bytes = new TextEncoder().encode(text);
	return { set: (next: string) => (bytes = new TextEncoder().encode(next)), size: async () => bytes.length, read: async (at: number, length: number) => bytes.subarray(at, at + length) };
}
const all = (extra: Partial<Filter> = {}): Filter => ({ levels: Array(6).fill(true), ...extra });
async function filtered(index: LineIndex, filter: Filter) {
	const out: number[] = [];
	await index.filter(filter, 0, (lines) => out.push(...lines), new AbortController().signal);
	return out;
}

describe('log lines', () => {
	it('knows levels', () => {
		expect(['[12:00:01] [Server thread/WARN]: x', '2026-01-01 ERROR boom', '{"level":"debug"}', '[info] ok', 'warning: old', 'There was no error here', '12:00:01 err x'].map(levelOf)).toEqual([4, 5, 2, 3, 4, 0, 5]);
	});
	it('knows times', () => {
		expect(stampOf('2026-01-31T14:05:09,123 INFO')).toEqual({ day: '2026-01-31', time: '14:05:09.123' });
		expect(stampOf('[14:05:09] [main/INFO]: x')).toEqual({ day: '', time: '14:05:09' });
		expect(stampOf('1.1.1.1 - - [10/Oct/2025:13:55:36 +0200] "GET"')).toEqual({ day: '2025-10-10', time: '13:55:36' });
		expect(stampOf('[31Jan2026 14:05:09.123] [main/INFO]')).toEqual({ day: '2026-01-31', time: '14:05:09.123' });
		expect(readStamp('9:30')).toEqual({ day: '', time: '09:30' });
		expect(readStamp('soon')).toBeUndefined();
		const at = { day: '2026-01-31', time: '14:05:09' };
		expect(inRange(at, readStamp('14:05'), readStamp('14:05'))).toBe(true);
		expect(inRange(at, readStamp('14:06'), undefined)).toBe(false);
		expect(inRange(at, readStamp('2026-02-01'), undefined)).toBe(false);
		expect(inRange(at, undefined, readStamp('2026-01-31'))).toBe(true);
		expect(inRange(at, undefined, readStamp('2026-01-31 14:04'))).toBe(false);
	});
	it('goes on where the file grows', async () => {
		const source = file('one\r\ntwo ERROR\n  at x\nthr');
		const index = new LineIndex(source);
		expect(await index.update()).toBe(true);
		expect(index.count).toBe(4);
		expect([0, 1, 2, 3].map((l) => index.level(l))).toEqual([0, 5, 5, 0]);
		source.set('one\r\ntwo ERROR\n  at x\nthree é INFO\nfour\n');
		await index.update();
		expect(index.count).toBe(5);
		expect(await index.textOf([0, 3, 4])).toEqual(['one', 'three é INFO', 'four']);
		expect(index.level(3)).toBe(3);
		source.set('new\n');
		expect(await index.update()).toBe(false);
		expect(await index.textOf([0])).toEqual(['new']);
		expect(index.count).toBe(1);
	});
	it('reads long files in parts', async () => {
		const source = file(`${'x'.repeat(5_000_000)}\n${'line INFO\n'.repeat(100_000)}`);
		const index = new LineIndex(source);
		await index.update();
		// The very long line is cut where a part ends.
		expect(index.count).toBeLessThanOrEqual(100_002);
		expect((await index.textOf([index.count - 1]))[0]).toBe('line INFO');
	});
	it('filters', async () => {
		const index = new LineIndex(file('10:00:00 INFO a\n10:01:00 ERROR b\n  at b\n10:02:00 WARN a\n'));
		await index.update();
		expect(isFilter(all())).toBe(false);
		expect(await filtered(index, all({ levels: [true, true, true, true, false, true] }))).toEqual([0, 1, 2]);
		expect(await filtered(index, all({ test: (l) => l.endsWith('a') }))).toEqual([0, 3]);
		expect(await filtered(index, all({ from: readStamp('10:01'), until: readStamp('10:01') }))).toEqual([1, 2]);
	});
});

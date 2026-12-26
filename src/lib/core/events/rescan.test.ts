import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Rescan } from './rescan';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('finishes a slow look while things keep changing, then rests', async () => {
	let started = 0;
	let finished = 0;
	const scan = new Rescan(async () => {
		started++;
		await new Promise((done) => setTimeout(done, 10_000));
		finished++;
	});
	scan.now();
	const changes = setInterval(() => scan.later(), 300);
	await vi.advanceTimersByTimeAsync(60_000);
	expect([started, finished]).toEqual([1, 1]);
	await vi.advanceTimersByTimeAsync(170_000);
	expect([started, finished]).toEqual([2, 2]);
	clearInterval(changes);
	scan.cancel();
	await vi.advanceTimersByTimeAsync(1_000_000);
	expect(started).toBe(2);
});

it('looks at another folder right after the running look', async () => {
	let started = 0;
	const scan = new Rescan(async () => {
		started++;
		await new Promise((done) => setTimeout(done, 100));
	});
	scan.now();
	await vi.advanceTimersByTimeAsync(50);
	scan.later();
	scan.now();
	await vi.advanceTimersByTimeAsync(60);
	expect(started).toBe(2);
});

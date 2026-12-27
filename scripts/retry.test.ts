import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retry } from './retry.ts';

describe('retry', () => {
	beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
	afterEach(() => vi.restoreAllMocks());

	it('goes on after a failure that passes', () => {
		const waited: number[] = [];
		let tries = 0;
		const step = () => {
			if (++tries < 3) throw new Error('503');
			return 'done';
		};
		expect(retry('download', step, [1, 2, 3], (seconds) => waited.push(seconds))).toBe('done');
		expect(waited).toEqual([1, 2]);
	});

	it('throws the last failure when it keeps failing', () => {
		let tries = 0;
		const step = () => {
			throw new Error(`try ${++tries}`);
		};
		expect(() => retry('download', step, [1, 2], () => {})).toThrow('try 3');
	});

	it('tries once without waits', () => {
		const step = vi.fn(() => {
			throw new Error('offline');
		});
		expect(() => retry('download', step, [])).toThrow('offline');
		expect(step).toHaveBeenCalledTimes(1);
	});
});

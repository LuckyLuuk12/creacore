import { describe, expect, it } from 'vitest';
import { applyMatrix, basicMatrix, keyVector, NO_TONE, toneMatrix, vignetteAt } from './tone';

const run = (color: number[], m: number[]) => {
	const data = new Uint8ClampedArray([...color, 255]);
	applyMatrix(data, m);
	return [...data.slice(0, 3)];
};
const kept = (color: number[], key: ReturnType<typeof keyVector>) => Math.min(1, Math.max(0, color.reduce((n, v, i) => n + (v / 255) * key[i]!, key[3])));

describe('colour changes', () => {
	it('leaves grey alone when the hue turns, and does nothing by default', () => {
		expect(toneMatrix(NO_TONE)).toBeUndefined();
		for (const v of run([120, 120, 120], toneMatrix({ ...NO_TONE, hue: 90 })!)) expect(Math.abs(v - 120)).toBeLessThanOrEqual(1);
		expect(run([10, 200, 30], toneMatrix({ ...NO_TONE, invert: 1 })!)).toEqual([245, 55, 225]);
	});

	it('mixes brightness, contrast and saturation as CSS does', () => {
		expect(run([10, 200, 30], basicMatrix(1, 1, 1))).toEqual([10, 200, 30]);
		const [r, g, b] = run([10, 200, 30], basicMatrix(1, 1, 0));
		expect(r).toBe(g);
		expect(g).toBe(b);
	});

	it('takes a green screen away and keeps skin, white and black', () => {
		const key = keyVector({ color: '#2fb14a', strength: 0.4, softness: 0.15 });
		expect(kept([47, 177, 74], key)).toBe(0);
		expect(kept([40, 160, 65], key)).toBe(0);
		for (const color of [[224, 172, 140], [255, 255, 255], [10, 10, 10], [200, 30, 40], [40, 60, 200]]) expect(kept(color, key)).toBe(1);
	});

	it('takes white or black away', () => {
		const white = keyVector({ color: '#ffffff', strength: 0.15, softness: 0.05 });
		expect(kept([255, 255, 255], white)).toBe(0);
		expect(kept([120, 120, 120], white)).toBe(1);
		const black = keyVector({ color: '#000000', strength: 0.15, softness: 0.05 });
		expect(kept([0, 0, 0], black)).toBe(0);
		expect(kept([120, 120, 120], black)).toBe(1);
	});

	it('darkens corners only', () => {
		expect(vignetteAt(1, 0)).toBe(1);
		expect(vignetteAt(1, 1)).toBeCloseTo(0.0625);
		expect(vignetteAt(0, 1)).toBe(1);
	});
});

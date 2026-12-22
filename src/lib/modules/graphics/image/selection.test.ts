import { expect, it } from 'vitest';
import { pixels } from './raster';
import { clampSelection, combine, erase, fullMask, invert, isSelected, keepOutside, outline, polygonSelection, selectionFrom } from './selection';

const show = (m: Uint8Array, w: number) => Array.from({ length: m.length / w }, (_, y) => m.slice(y * w, (y + 1) * w).join(''));

it('selects the inside of a drawn outline', () => {
	const triangle = polygonSelection([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }], 5, 5)!;
	expect(show(fullMask(triangle, 5, 5), 5)).toEqual(['11100', '11000', '10000', '00000', '00000']);
	expect(isSelected(triangle, 1.9, 1.2)).toBe(true);
	expect(isSelected(triangle, 2.1, 2.1)).toBe(false);
	// A drawn rectangle is an ordinary selection.
	expect(polygonSelection([{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 4 }, { x: 1, y: 4 }], 5, 5)).toEqual({ x: 1, y: 1, w: 2, h: 3 });
	expect(polygonSelection([{ x: 1, y: 1 }], 5, 5)).toBeUndefined();
	expect(polygonSelection([{ x: -9, y: -9 }, { x: 99, y: -9 }, { x: 99, y: 99 }, { x: -9, y: 99 }], 3, 2)).toEqual({ x: 0, y: 0, w: 3, h: 2 });
});

it('adds, subtracts, inverts and clips', () => {
	const a = { x: 0, y: 0, w: 2, h: 2 };
	const l = combine(a, { x: 2, y: 0, w: 1, h: 1 }, 'add', 4, 3)!;
	expect(show(fullMask(l, 4, 3), 4)).toEqual(['1110', '1100', '0000']);
	expect(combine(l, { x: 2, y: 0, w: 1, h: 1 }, 'subtract', 4, 3)).toEqual(a);
	expect(combine(a, a, 'subtract', 4, 3)).toBeUndefined();
	expect(show(fullMask(invert(l, 4, 3), 4, 3), 4)).toEqual(['0001', '0011', '1111']);
	expect(invert(undefined, 4, 3)).toEqual({ x: 0, y: 0, w: 4, h: 3 });
	expect(clampSelection({ ...l, x: -1 }, 4, 3)).toEqual({ x: 0, y: 0, w: 2, h: 2, mask: Uint8Array.from([1, 1, 1, 0]) });
	expect(clampSelection({ ...a, x: 9 }, 4, 3)).toBeUndefined();
});

it('draws every edge once, and changes only what is selected', () => {
	const ring = selectionFrom(Uint8Array.from([1, 1, 1, 1, 0, 1, 1, 1, 1]), 3, 3)!;
	const lines = outline(ring);
	const length = Array.from({ length: lines.length / 4 }, (_, i) => Math.abs(lines[i * 4]! - lines[i * 4 + 2]!) + Math.abs(lines[i * 4 + 1]! - lines[i * 4 + 3]!)).reduce((a, b) => a + b);
	expect(length).toBe(12 + 4);
	const red = pixels(3, 3, [255, 0, 0, 255]);
	const blue = pixels(3, 3, [0, 0, 255, 255]);
	keepOutside(red, blue, ring);
	expect([...red.data.slice(16, 20), red.data[0]]).toEqual([0, 0, 255, 255, 255]);
	const area = { x: 1, y: 1, w: 2, h: 2 };
	const part = pixels(2, 2, [9, 9, 9, 255]);
	erase(part, area, ring, true);
	expect([part.data[3], part.data[7]]).toEqual([0, 255]);
	erase(part, area, ring, false);
	expect(part.data[7]).toBe(0);
});

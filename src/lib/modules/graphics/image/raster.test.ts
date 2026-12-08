import { describe, expect, it } from 'vitest';
import { anchorOffset, applyEffect, diffPixels, extractPalette, fillMask, keepAspect, linePoints, parseHex, pixels, rectBetween, toHex, type Rgba } from './raster';

const RED: Rgba = [255, 0, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];

function set(p: ReturnType<typeof pixels>, x: number, y: number, c: Rgba) {
	p.data.set(c, (y * p.width + x) * 4);
}

describe('raster', () => {
	it('parses and formats hex colours', () => {
		expect(parseHex('#f00')).toEqual([255, 0, 0, 255]);
		expect(parseHex('#00ff0080')).toEqual([0, 255, 0, 128]);
		expect(toHex([255, 0, 0, 255])).toBe('#ff0000');
		expect(toHex([0, 0, 0, 0])).toBe('#00000000');
	});

	it('fills the connected area only', () => {
		const p = pixels(5, 5, RED);
		for (let y = 0; y < 5; y++) set(p, 2, y, BLUE); // a wall in the middle
		const { mask, bounds } = fillMask(p, 0, 0, 0);
		expect(mask.reduce((a, b) => a + b, 0)).toBe(10);
		expect(bounds).toEqual({ x: 0, y: 0, w: 2, h: 5 });
		const global = fillMask(p, 0, 0, 0, false);
		expect(global.mask.reduce((a, b) => a + b, 0)).toBe(20);
	});

	it('keeps the exact colours of images with few of them', () => {
		const p = pixels(4, 1, RED);
		set(p, 3, 0, BLUE);
		const palette = extractPalette(p, 16);
		expect(palette.merged).toBe(false);
		expect(palette.colors.map((c) => c.hex)).toEqual(['#ff0000', '#0000ff']);
		expect(palette.colors[0]!.share).toBeCloseTo(0.75);
	});

	it('extracts the main colours of an image with many shades', () => {
		// Left half: red in 100 slightly different shades; right quarter: blue shades; the rest: white.
		const p = pixels(200, 100, [255, 255, 255, 255]);
		for (let y = 0; y < 100; y++)
			for (let x = 0; x < 200; x++) {
				if (x < 100) set(p, x, y, [200 + ((x + y) % 50), (y % 10) * 2, 0, 255]);
				else if (x < 150) set(p, x, y, [0, (x % 10) * 2, 180 + (y % 40), 255]);
			}
		const palette = extractPalette(p, 8);
		expect(palette.merged).toBe(true);
		expect(palette.distinct).toBeGreaterThan(100);
		expect(palette.colors.length).toBeLessThanOrEqual(8);
		// Every colour belongs to one of the three areas, which keep their coverage.
		const family = (hex: string) => {
			const [r, , b] = parseHex(hex);
			return r! > 240 && b! > 240 ? 'white' : b! > 150 ? 'blue' : r! > 180 ? 'red' : 'other';
		};
		const coverage: Record<string, number> = {};
		for (const c of palette.colors) coverage[family(c.hex)] = (coverage[family(c.hex)] ?? 0) + c.share;
		expect(coverage.other).toBeUndefined();
		expect(coverage.red).toBeCloseTo(0.5, 1);
		expect(coverage.blue).toBeCloseTo(0.25, 1);
		expect(coverage.white).toBeCloseTo(0.25, 1);
		// Largest first.
		const shares = palette.colors.map((c) => c.share);
		expect(shares).toEqual([...shares].sort((a, b) => b - a));
		expect(palette.colors.reduce((a, c) => a + c.share, 0)).toBeCloseTo(1);
	});

	it('diffs images and their sizes', () => {
		const a = pixels(2, 2, RED);
		const b = pixels(3, 2, RED);
		set(b, 0, 0, BLUE);
		const diff = diffPixels(a, b);
		expect(diff.changed).toBe(3); // one changed pixel plus the new column
		expect(diff.bounds).toEqual({ x: 0, y: 0, w: 3, h: 2 });
		expect(diffPixels(a, pixels(2, 2, RED)).changed).toBe(0);
	});

	it('draws lines and rectangles between points', () => {
		expect(linePoints(0, 0, 3, 0)).toHaveLength(4);
		expect(linePoints(0, 0, 2, 2)).toEqual([
			[0, 0],
			[1, 1],
			[2, 2]
		]);
		expect(rectBetween({ x: 4.5, y: 1 }, { x: 1, y: 3.2 })).toEqual({ x: 1, y: 1, w: 4, h: 3 });
	});

	it('applies effects', () => {
		const p = pixels(1, 1, [200, 100, 50, 255]);
		applyEffect(p, 'invert', RED, BLUE);
		expect([...p.data]).toEqual([55, 155, 205, 255]);
		const q = pixels(1, 1, BLUE);
		applyEffect(q, 'removeColor', RED, BLUE);
		expect(q.data[3]).toBe(0);
	});

	it('keeps the aspect ratio and anchors canvas resizes', () => {
		expect(keepAspect(200, 100, 'width', 100)).toEqual({ width: 100, height: 50 });
		expect(anchorOffset({ w: 10, h: 10 }, { w: 20, h: 30 }, 'center')).toEqual({ x: 5, y: 10 });
		expect(anchorOffset({ w: 10, h: 10 }, { w: 20, h: 30 }, 'bottom-right')).toEqual({ x: 10, y: 20 });
	});
});

import { describe, expect, it } from 'vitest';
import { anchorOffset, applyEffect, countColors, diffPixels, fillMask, keepAspect, linePoints, parseHex, pixels, rectBetween, toHex, type Rgba } from './raster';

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

	it('counts colours by frequency', () => {
		const p = pixels(3, 1, RED);
		set(p, 2, 0, BLUE);
		const { colors, distinct } = countColors(p);
		expect(distinct).toBe(2);
		expect(colors[0]).toEqual({ hex: '#ff0000', count: 2 });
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

import { expect, it } from 'vitest';
import { adjust, blur, NO_ADJUSTMENTS, pixelate } from './adjust';

const picture = (width: number, height: number, f: (x: number, y: number) => number[]) => {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(f(x, y), (y * width + x) * 4);
	return { width, height, data };
};

it('changes nothing by default', () => {
	const p = picture(5, 4, (x, y) => [x * 40, y * 60, 90, 255]);
	const before = p.data.slice();
	adjust(p, NO_ADJUSTMENTS);
	expect(p.data).toEqual(before);
});

it('blurs evenly, without dark edges next to transparent pixels', () => {
	const p = picture(41, 1, (x) => (x < 20 ? [200, 100, 50, 255] : [0, 0, 0, 0]));
	blur(p, 3);
	expect([...p.data.slice(0, 4)]).toEqual([200, 100, 50, 255]);
	expect(p.data[20 * 4 + 3]).toBeGreaterThan(90);
	expect(p.data[20 * 4 + 3]).toBeLessThan(130);
	expect(Math.abs(p.data[20 * 4]! - 200)).toBeLessThanOrEqual(1);
	const flat = picture(9, 9, () => [80, 80, 80, 255]);
	blur(flat, 20);
	expect([...new Set(flat.data)]).toEqual([80, 255]);
});

it('makes blocks, steps, grain and glow', () => {
	const p = picture(4, 2, (x) => [x * 60, 0, 0, 255]);
	pixelate(p, 2);
	expect([p.data[0], p.data[4], p.data[8]]).toEqual([30, 30, 150]);
	const steps = picture(2, 1, (x) => [x ? 200 : 40, 0, 0, 255]);
	adjust(steps, { ...NO_ADJUSTMENTS, posterize: 2 });
	expect([steps.data[0], steps.data[4]]).toEqual([0, 255]);
	const [a, b] = [picture(8, 8, () => [128, 128, 128, 255]), picture(8, 8, () => [128, 128, 128, 255])];
	for (const x of [a, b]) adjust(x, { ...NO_ADJUSTMENTS, grain: 0.5 });
	expect(a.data).toEqual(b.data);
	expect(new Set(a.data).size).toBeGreaterThan(10);
	const lamp = picture(21, 21, (x, y) => (Math.hypot(x - 10, y - 10) < 4 ? [255, 255, 255, 255] : [20, 20, 20, 255]));
	adjust(lamp, { ...NO_ADJUSTMENTS, glow: 1 });
	expect(lamp.data[(10 * 21 + 15) * 4]).toBeGreaterThan(30);
});

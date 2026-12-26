import { describe, expect, it } from 'vitest';
import { findObject, gridCut } from './cut';
import { growMask, polishMask } from './mask-tools';

/** A two-coloured ball on a noisy gradient. */
function scene(width: number, height: number) {
	const data = new Uint8ClampedArray(width * height * 4);
	const truth = new Uint8Array(width * height);
	const [cx, cy, r] = [width * 0.45, height * 0.55, Math.min(width, height) * 0.25];
	let seed = 7;
	const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 24;
	for (let y = 0, i = 0; y < height; y++)
		for (let x = 0; x < width; x++, i++) {
			const inside = Math.hypot(x - cx, y - cy) < r;
			truth[i] = inside ? 1 : 0;
			const color = inside ? (y < cy ? [200, 60, 50] : [225, 170, 60]) : [60 + (x / width) * 50, 110 + (y / height) * 40, 150];
			for (let c = 0; c < 3; c++) data[i * 4 + c] = color[c]! + noise();
			data[i * 4 + 3] = 255;
		}
	return { picture: { width, height, data }, truth, box: { x: cx - r * 1.2, y: cy - r * 1.2, w: r * 2.4, h: r * 2.4 }, point: { x: cx, y: cy - r / 2 } };
}
const overlap = (a: Uint8Array, b: Uint8Array) => {
	let both = 0;
	let any = 0;
	a.forEach((v, i) => {
		if (v && b[i]) both++;
		if (v || b[i]) any++;
	});
	return both / any;
};

describe('magic select', () => {
	it('finds an object of two colours in a box, at full size', () => {
		const s = scene(900, 640);
		expect(overlap(findObject(s.picture, { box: s.box }), s.truth)).toBeGreaterThan(0.97);
	});

	it('finds what was clicked', () => {
		const s = scene(300, 220);
		const found = findObject(s.picture, { point: s.point });
		expect(found[Math.round(s.point.y) * 300 + Math.round(s.point.x)]).toBe(1);
		expect(found[0]).toBe(0);
		expect(overlap(found, s.truth)).toBeGreaterThan(0.45);
	});

	it('survives tiny pictures and boxes over the edge', () => {
		const s = scene(3, 2);
		expect(findObject(s.picture, { box: { x: -5, y: -5, w: 50, h: 50 } })).toHaveLength(6);
		expect(findObject(s.picture, { point: { x: 2.9, y: 1.9 } })).toHaveLength(6);
	});

	it('cuts where it is cheapest', () => {
		const links = new Float32Array(5 * 4);
		[9, 1, 9, 9].forEach((v, i) => (links[i * 4] = v));
		expect([...gridCut(5, 1, Float32Array.from([50, 0, 0, 0, -50]), links)]).toEqual([1, 1, 0, 0, 0]);
	});

	it('drops specks, fills pinholes, grows and shrinks', () => {
		const data = new Uint8Array(400);
		for (let y = 4; y < 16; y++) data.fill(1, y * 20 + 4, y * 20 + 16);
		data[10 * 20 + 10] = 0;
		data[0] = 1;
		const clean = polishMask({ width: 20, height: 20, data });
		expect(clean[0]).toBe(0);
		expect(clean[10 * 20 + 10]).toBe(1);
		const sum = (m: Uint8Array) => m.reduce((n, v) => n + v, 0);
		const mask = { width: 20, height: 20, data: clean };
		expect(sum(growMask(mask, 1))).toBeGreaterThan(sum(clean));
		expect(sum(growMask(mask, -2))).toBe(64);
	});
});

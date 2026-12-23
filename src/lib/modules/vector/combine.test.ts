import { describe, expect, it } from 'vitest';
import { combine, type Combination } from './combine';
import { parsePath, toNodes, writePath, type Segment } from './path';

const rect = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h${-w}Z`;
const circle = (x: number, y: number, r: number) => `M${x - r} ${y}A${r} ${r} 0 0 1 ${x + r} ${y}A${r} ${r} 0 0 1 ${x - r} ${y}Z`;
const of = (how: Combination, ...d: string[]) => combine(d.map((path) => [{ path: parsePath(path) }]), how);

/** Measured along a fine outline; holes count as negative. */
function area(path: readonly Segment[]): number {
	let [sum, x, y, sx, sy] = [0, 0, 0, 0, 0];
	const to = (nx: number, ny: number) => {
		sum += x * ny - nx * y;
		[x, y] = [nx, ny];
	};
	for (const s of path) {
		if (s.type === 'M') [x, y, sx, sy] = [s.x, s.y, s.x, s.y];
		else if (s.type === 'Z') to(sx, sy);
		else if (s.type !== 'C') to(s.x, s.y);
		else {
			const [px, py] = [x, y];
			for (let i = 1; i <= 200; i++) {
				const [t, u] = [i / 200, 1 - i / 200];
				to(u ** 3 * px + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t ** 3 * s.x, u ** 3 * py + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t ** 3 * s.y);
			}
		}
	}
	return Math.abs(sum / 2);
}
const rings = (p: Segment[]) => toNodes(p).length;
const nodes = (p: Segment[]) => toNodes(p).reduce((n, s) => n + s.nodes.length, 0);

describe('combining shapes', () => {
	const [a, b] = [rect(0, 0, 10, 10), rect(5, 5, 10, 10)];
	it('works on overlapping rectangles', () => {
		expect(area(of('union', a, b))).toBeCloseTo(175);
		expect(nodes(of('union', a, b))).toBe(8);
		expect(area(of('subtract', a, b))).toBeCloseTo(75);
		expect(area(of('intersect', a, b))).toBeCloseTo(25);
		expect(area(of('exclude', a, b))).toBeCloseTo(150);
	});
	it('joins what shares an edge, without points left on it', () => {
		const joined = of('union', rect(0, 0, 10, 10), rect(10, 0, 10, 10));
		expect(area(joined)).toBeCloseTo(200);
		expect([rings(joined), nodes(joined)]).toEqual([1, 4]);
		expect(area(of('union', rect(0, 0, 10, 10), rect(10, 3, 5, 4)))).toBeCloseTo(120);
	});
	it('takes equal shapes as one', () => {
		expect(area(of('union', a, a))).toBeCloseTo(100);
		expect(area(of('union', circle(5, 5, 5), circle(5, 5, 5)))).toBeCloseTo(Math.PI * 25, 1);
		expect(of('subtract', a, a)).toEqual([]);
		expect(of('exclude', a, a)).toEqual([]);
		expect(area(of('intersect', a, a))).toBeCloseTo(100);
	});
	it('makes holes, and keeps what lies apart', () => {
		const hole = of('subtract', rect(0, 0, 10, 10), rect(3, 3, 4, 4));
		expect([rings(hole), Math.round(area(hole))]).toEqual([2, 84]);
		expect(rings(of('union', rect(0, 0, 4, 4), rect(6, 0, 4, 4)))).toBe(2);
		expect(of('intersect', rect(0, 0, 4, 4), rect(6, 0, 4, 4))).toEqual([]);
		expect(rings(of('union', rect(0, 0, 4, 4), rect(4, 4, 4, 4)))).toBe(2);
	});
	it('keeps curves', () => {
		const [c, d] = [circle(0, 0, 10), circle(10, 0, 10)];
		const lens = 2 * 100 * Math.acos(0.5) - 5 * Math.sqrt(300);
		expect(area(of('intersect', c, d))).toBeCloseTo(lens, 0);
		expect(area(of('union', c, d))).toBeCloseTo(200 * Math.PI - lens, 0);
		expect(of('union', c, d).length).toBeLessThan(14);
		expect(area(of('subtract', rect(-10, -10, 20, 20), c))).toBeCloseTo(400 - 100 * Math.PI, 0);
		expect(rings(of('subtract', c, circle(0, 0, 5)))).toBe(2);
	});
	it('follows the fill rule, and closes open outlines', () => {
		const star = 'M50 0L79 90L2 35L98 35L21 90Z';
		const plain = combine([[{ path: parsePath(star) }]], 'union');
		const holed = combine([[{ path: parsePath(star), evenOdd: true }]], 'union');
		expect(area(plain)).toBeGreaterThan(area(holed));
		expect(rings(plain)).toBe(1);
		expect(area(of('union', 'M0 0L10 0L10 10L0 10', rect(20, 0, 1, 1)))).toBeCloseTo(101);
	});
	it('takes the parts of a group together, and more than two objects', () => {
		const pair = [{ path: parsePath(rect(0, 0, 4, 10)) }, { path: parsePath(rect(6, 0, 4, 10)) }];
		expect(area(combine([[{ path: parsePath(a) }], pair], 'subtract'))).toBeCloseTo(20);
		expect(area(of('subtract', a, rect(0, 0, 2, 2), rect(8, 8, 2, 2)))).toBeCloseTo(92);
	});
	it('agrees with counting, whatever the shapes', () => {
		const wrong: string[] = [];
		let seed = 7;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		const n = () => Math.round(random() * 20) * 5;
		for (let i = 0; i < 400; i++) {
			const shape = () => (random() < 0.4 ? rect(n(), n(), n() + 5, n() + 5) : random() < 0.5 ? circle(n(), n(), n() / 2 + 5) : `M${n()} ${n()}C${n()} ${n()} ${n()} ${n()} ${n()} ${n()}S${n()} ${n()} ${n()} ${n()}Z`);
			const [p, q] = [shape(), shape()];
			const [one, two, both, either, first, not] = [of('union', p), of('union', q), of('intersect', p, q), of('union', p, q), of('subtract', p, q), of('exclude', p, q)].map(area) as [number, number, number, number, number, number];
			const off = Math.max(Math.abs(one + two - both - either), Math.abs(one - both - first), Math.abs(either - both - not));
			if (off > 1) wrong.push(`${off.toFixed(1)}: ${p} and ${q}`);
		}
		expect(wrong).toEqual([]);
	});
	it('writes the same path however it is read', () => {
		const u = of('union', a, circle(10, 5, 4));
		expect(area(parsePath(writePath(u)))).toBeCloseTo(area(u), 1);
	});
});

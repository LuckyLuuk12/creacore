import { describe, expect, it } from 'vitest';
import { applyTo, fromNodes, invert, multiply, parsePath, parseTransform, rotation, scaling, simplify, splitAfter, toNodes, transformPath, writePath, writeTransform } from './path';

const same = (d: string) => writePath(parsePath(d));

describe('path data', () => {
	it('reads relative, short and joined commands', () => {
		expect(same('m10 10h5v5l-5 0z')).toBe('M10 10 L15 10 L15 15 L10 15 Z');
		expect(same('M0 0 10 10 20 0')).toBe('M0 0 L10 10 L20 0');
		expect(same('M.5.5L-1-1e1')).toBe('M0.5 0.5 L-1 -10');
	});
	it('goes on from the start after closing', () => {
		expect(same('M5 5h5zl1 1')).toBe('M5 5 L10 5 Z L6 6');
	});
	it('mirrors handles', () => {
		expect(same('M0 0C0 1 2 3 4 4S8 8 9 9')).toBe('M0 0 C0 1 2 3 4 4 C6 5 8 8 9 9');
		expect(same('M0 0Q3 3 6 0T12 0')).toBe('M0 0 C2 2 4 2 6 0 C8 -2 10 -2 12 0');
	});
	it('turns arcs into curves, with flags written together', () => {
		const arc = parsePath('M0 0a5 5 0 0110 0');
		expect(arc.at(-1)).toMatchObject({ x: 10, y: 0 });
		expect(arc).toHaveLength(3);
		expect((arc[1] as { y: number }).y).toBeCloseTo(-5);
	});
	it('stops at a mistake', () => {
		expect(same('M0 0L5 5L3')).toBe('M0 0 L5 5');
		expect(same('L5 5')).toBe('');
	});
});

describe('points', () => {
	it('goes to points and back', () => {
		for (const d of ['M0 0 L10 0 L10 10 Z', 'M0 0 C0 5 5 10 10 10 L20 0', 'M0 0 C1 1 9 1 10 0 C9 -1 1 -1 0 0 Z']) expect(writePath(fromNodes(toNodes(parsePath(d))))).toBe(d);
	});
	it('adds a point without changing the shape', () => {
		const [path] = toNodes(parsePath('M0 0 C0 4 8 4 8 0'));
		const next = splitAfter(path!, 0);
		expect(next.nodes).toHaveLength(3);
		expect(next.nodes[1]).toMatchObject({ x: 4, y: 3 });
	});
	it('leaves out points on a line', () => {
		expect(simplify([0, 1, 2, 3].map((x) => ({ x, y: 0 })), 0.1)).toHaveLength(2);
	});
});

describe('matrices', () => {
	it('combines and undoes', () => {
		const m = multiply(rotation(30, { x: 5, y: 5 }), scaling(2, 3, { x: 1, y: 1 }));
		const p = applyTo(invert(m)!, applyTo(m, { x: 7, y: -2 }));
		expect(p.x).toBeCloseTo(7);
		expect(p.y).toBeCloseTo(-2);
	});
	it('reads and writes transforms', () => {
		expect(applyTo(parseTransform('translate(10 5) scale(2)'), { x: 1, y: 1 })).toEqual({ x: 12, y: 7 });
		expect(writeTransform(parseTransform('translate(10,5)'))).toBe('translate(10 5)');
		expect(writeTransform(parseTransform('rotate(0)'))).toBe('');
	});
	it('moves a path', () => {
		expect(writePath(transformPath(parsePath('M0 0L1 1'), [1, 0, 0, 1, 2, 3]))).toBe('M2 3 L3 4');
	});
});

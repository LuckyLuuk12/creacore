import { expect, it } from 'vitest';
import { buildGraph, step } from './graph';

it('draws linked notes closer than others, and stays in bounds', () => {
	const links = new Map([
		['a', [{ to: 'b', exists: true }, { to: 'gone', exists: false }]],
		['b', [{ to: 'a', exists: true }]],
		['c', []],
		['d', []]
	]);
	const g = buildGraph(links, () => true);
	expect(g.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c', 'd', 'gone']);
	expect(g.edges).toHaveLength(2);
	for (let i = 0; i < 400; i++) step(g, 1 - i / 400);
	const at = (id: string) => g.nodes.find((n) => n.id === id)!;
	const far = (x: string, y: string) => Math.hypot(at(x).x - at(y).x, at(x).y - at(y).y);
	expect(far('a', 'b')).toBeLessThan(far('c', 'd') + 60);
	expect(g.nodes.every((n) => Math.hypot(n.x, n.y) < 1000)).toBe(true);
	expect(buildGraph(links, (f) => f === 'c').nodes.map((n) => n.id)).toEqual(['c']);
});

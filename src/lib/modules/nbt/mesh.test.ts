import { expect, it } from 'vitest';
import { buildMesh } from './mesh';
import { ModelReader, simpleShape, SIDES, STEP, type Face, type Side } from './models';
import { parseState, type Structure } from './structure';

const structure = (size: [number, number, number], palette: string[], blocks: number[]): Structure => ({ size, palette: palette.map(parseState), blocks: Int32Array.from(blocks), entities: 0, kind: '' });
const faces = (s: Structure, low?: number, high?: number) => {
	const m = buildMesh(s, s.palette.map(simpleShape), new Map(), [0, 0, 1, 1], low, high);
	return [m.solid.index.length / 6, m.clear.index.length / 6];
};
const sideOf = (f: Face): Side => {
	const [a, b, c] = f.corners as [number, number, number][];
	const u = b!.map((n, i) => n - a![i]!) as [number, number, number];
	const v = c!.map((n, i) => n - b![i]!) as [number, number, number];
	const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
	return SIDES.find((d) => STEP[d].every((n, i) => Math.abs(n - Math.sign(Math.round(normal[i]! * 1000))) < 0.01))!;
};

it('leaves out hidden faces', () => {
	expect(faces(structure([2, 1, 1], ['stone', 'glass'], [0, 0]))).toEqual([10, 0]);
	expect(faces(structure([2, 1, 1], ['stone', 'glass'], [0, 1]))).toEqual([6, 5]);
	expect(faces(structure([2, 1, 1], ['stone', 'glass'], [1, 1]))).toEqual([0, 10]);
	expect(faces(structure([2, 1, 1], ['air', 'stone'], [0, -1]))).toEqual([0, 0]);
	expect(faces(structure([1, 3, 1], ['stone'], [0, 0, 0]), 1, 1)).toEqual([6, 0]);
	expect(simpleShape(parseState('stone')).faces.map(sideOf)).toEqual(SIDES);
});

it('reads models with parents, turns and parts', async () => {
	const files: Record<string, unknown> = {
		'assets/minecraft/blockstates/log.json': { variants: { 'axis=y': { model: 'minecraft:block/log' }, 'axis=x': [{ model: 'block/log', x: 90, y: 90 }] } },
		'assets/minecraft/models/block/log.json': { parent: 'block/cube', textures: { end: 'block/log_top', side: { sprite: 'minecraft:block/log' }, particle: '#side' } },
		'assets/minecraft/models/block/cube.json': {
			textures: { up: '#end', down: '#end', other: '#side' },
			elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(SIDES.map((s) => [s, { texture: s === 'up' || s === 'down' ? `#${s}` : '#other', cullface: s }])) }]
		},
		'assets/minecraft/blockstates/fence.json': { multipart: [{ apply: { model: 'block/post' } }, { when: { OR: [{ north: 'true' }, { east: 'true|low' }] }, apply: { model: 'block/post' } }] },
		'assets/minecraft/models/block/post.json': { elements: [{ from: [6, 0, 6], to: [10, 16, 10], faces: { up: { texture: '#none', uv: [0, 0, 8, 8], rotation: 90, tintindex: 0 } } }] }
	};
	const reader = new ModelReader({ read: async (p) => (files[p] ? new TextEncoder().encode(JSON.stringify(files[p])) : undefined) });
	const upright = (await reader.shape(parseState('log[axis=y]')))!;
	expect(upright.solid).toBe(true);
	expect(upright.faces.map((f) => f.texture)).toEqual(['minecraft:block/log_top', 'minecraft:block/log_top', ...Array(4).fill('minecraft:block/log')]);
	const lying = (await reader.shape(parseState('log[axis=x]')))!;
	expect(lying.faces.filter((f) => f.texture?.endsWith('_top')).map((f) => f.cull).sort()).toEqual(['east', 'west']);
	for (const f of [...upright.faces, ...lying.faces]) expect(f.cull).toBe(sideOf(f));
	expect((await reader.shape(parseState('fence')))!.faces.length).toBe(1);
	const joined = (await reader.shape(parseState('fence[east=low]')))!;
	expect([joined.faces.length, joined.faces[0]!.uv, joined.solid]).toEqual([2, [[0, 0.5], [0.5, 0.5], [0.5, 0], [0, 0]], false]);
	expect(await reader.shape(parseState('mod:thing'))).toBeUndefined();
});

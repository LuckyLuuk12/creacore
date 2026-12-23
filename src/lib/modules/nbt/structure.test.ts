import { expect, it } from 'vitest';
import { adopt } from '#lib/modules/data-tree/node.ts';
import { make, setNumbers, type NbtNode } from './nbt';
import { countBlocks, readStructure } from './structure';
import { boxesOf } from './shapes';

type Value = number | string | NbtNode | Value[] | { [key: string]: Value };
const nbt = (v: Value): NbtNode => {
	if (typeof v === 'number') return make('int', String(v));
	if (typeof v === 'string') return make('string', v);
	if (!Array.isArray(v) && typeof (v as NbtNode).type === 'string' && 'kind' in v) return v as NbtNode;
	const node = make(Array.isArray(v) ? 'list' : 'compound');
	for (const [key, value] of Object.entries(v)) adopt(node, Object.assign(nbt(value as Value), { key: Array.isArray(v) ? Number(key) : key }));
	return node;
};
const bytes = (...n: number[]) => {
	const node = make('byteArray');
	setNumbers(node, Int8Array.from(n));
	return node;
};
const names = (s: ReturnType<typeof readStructure>) => [...s!.blocks].map((n) => (n < 0 ? '' : s!.palette[n]!.name));

it('reads structures', () => {
	const vanilla = readStructure(nbt({ size: [2, 1, 2], palette: [{ Name: 'minecraft:stone' }, { Name: 'minecraft:oak_slab', Properties: { type: 'top' } }], blocks: [{ pos: [1, 0, 0], state: 0 }, { pos: [0, 0, 1], state: 1 }, { pos: [5, 0, 0], state: 1 }], entities: [] }));
	expect([names(vanilla), vanilla!.palette[1]!.properties, vanilla!.kind]).toEqual([['', 'stone', 'oak_slab', ''], { type: 'top' }, 'Structure']);

	const newest = readStructure(nbt({ size: [1, 1, 1], palette: [{ id: 'minecraft:oak_slab', properties: { type: 'top' } }], blocks: [{ pos: [0, 0, 0], state: 0 }] }));
	expect(newest!.palette).toEqual([{ name: 'oak_slab', properties: { type: 'top' } }]);

	const sponge = { Width: 2, Height: 2, Length: 1 };
	const palette = { 'minecraft:air': 0, 'minecraft:oak_log[axis=x]': 200 };
	expect(names(readStructure(nbt({ ...sponge, Palette: palette, BlockData: bytes(0, 0xc8, 1, 0xc8, 1, 0) })))).toEqual(['air', 'oak_log', 'oak_log', 'air']);
	const three = readStructure(nbt({ Schematic: { ...sponge, Blocks: { Palette: palette, Data: bytes(0xc8, 1, 0, 0, 0) } } }))!;
	expect([names(three)[0], countBlocks(three)]).toEqual(['oak_log', [{ name: 'oak_log', count: 1 }]]);

	const old = readStructure(nbt({ Width: 2, Height: 1, Length: 2, Blocks: bytes(1, 35, 53, 0), Data: bytes(1, 14, 5, 0) }));
	expect([names(old), old!.palette[2]!.properties]).toEqual([['granite', 'red_wool', 'oak_stairs', ''], { facing: 'west', half: 'top', shape: 'straight' }]);

	const bedrock = readStructure(nbt({ size: [2, 1, 2], structure: { block_indices: [[0, -1, 1, 0], [-1, 1, -1, -1]], palette: { default: { block_palette: [{ name: 'minecraft:dirt', states: {} }, { name: 'minecraft:water', states: {} }] } } } }));
	expect(names(bedrock)).toEqual(['dirt', 'water', 'water', 'dirt']);
	expect(readStructure(nbt({ a: 1 }))).toBeUndefined();
	expect(() => readStructure(nbt({ size: [9999, 9999, 9999], palette: [], blocks: [] }))).toThrow('too large');
});
it('reads packed numbers over the end of a long', () => {
	// 17 kinds take 5 bits, so the 13th is split over two longs.
	const want = Array.from({ length: 30 }, (_, i) => (i * 7) % 17);
	let all = 0n;
	want.forEach((n, i) => (all |= BigInt(n) << BigInt(i * 5)));
	const longs = make('longArray');
	setNumbers(longs, BigInt64Array.from([0n, 1n, 2n].map((i) => BigInt.asIntN(64, all >> (64n * i)))));
	const s = readStructure(nbt({ Metadata: {}, Regions: { r: { Position: { x: 5, y: 0, z: 1 }, Size: { x: -5, y: 2, z: 3 }, BlockStatePalette: Array.from({ length: 17 }, (_, i) => ({ Name: i ? `b${i}` : 'air' })), BlockStates: longs } } }));
	expect(s!.size).toEqual([5, 2, 3]);
	expect([...s!.blocks]).toEqual(want.map((n) => n || -1));
});
it('gives simple shapes', () => {
	const box = (name: string, properties = {}) => boxesOf({ name, properties }).length;
	expect([box('stone'), box('oak_stairs', { facing: 'east' }), box('oak_fence', { north: 'true', east: 'true' })]).toEqual([1, 2, 3]);
	expect(boxesOf({ name: 'mushroom_stem', properties: {} })).toEqual([[0, 0, 0, 1, 1, 1]]);
});

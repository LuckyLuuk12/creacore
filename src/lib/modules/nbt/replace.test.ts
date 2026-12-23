import { expect, it } from 'vitest';
import { adopt } from '#lib/modules/data-tree/node.ts';
import { make, readNbt, setNumbers, toSnbt, writeNbt, type NbtNode } from './nbt';
import { alike, packVarints, replaceBlocks } from './replace';
import { parseState, readStructure } from './structure';

type Value = number | string | NbtNode | Value[] | { [key: string]: Value };
const nbt = (v: Value): NbtNode => {
	if (typeof v === 'number') return make('int', String(v));
	if (typeof v === 'string') return make('string', v);
	if (!Array.isArray(v) && typeof (v as NbtNode).type === 'string' && 'kind' in v) return v as NbtNode;
	const node = make(Array.isArray(v) ? 'list' : 'compound');
	for (const [key, value] of Object.entries(v)) adopt(node, Object.assign(nbt(value as Value), { key: Array.isArray(v) ? Number(key) : key }));
	return node;
};
const array = (type: 'byteArray' | 'intArray' | 'longArray', numbers: Int8Array | Int32Array | BigInt64Array) => {
	const node = make(type);
	setNumbers(node, numbers);
	return node;
};
const states = (root: NbtNode) => {
	const s = readStructure(root)!;
	return [...s.blocks].map((n) => (n < 0 ? '' : [s.palette[n]!.name, ...Object.entries(s.palette[n]!.properties).map((p) => p.join('='))].join(' ')));
};
/** Replaces, looks, writes and reads the file, and takes it back. */
async function check(root: NbtNode, from: string, to: string) {
	const before = toSnbt(root);
	const change = replaceBlocks(root, from, parseState(to))!;
	expect(toSnbt(root)).toBe(before);
	change.redo();
	const after = states(root);
	const text = toSnbt(root);
	const again = await readNbt(await writeNbt({ root, name: '', packing: 'none', little: false }));
	expect(states(again.root)).toEqual(after);
	change.undo();
	expect(toSnbt(root)).toBe(before);
	change.redo();
	expect(toSnbt(root)).toBe(text);
	return { after, text };
}

const chest = (): Value => ({ size: [3, 1, 1], palette: [{ Name: 'minecraft:chest', Properties: { facing: 'east' } }, { Name: 'minecraft:stone' }], blocks: [{ pos: [0, 0, 0], state: 0, nbt: { id: 'minecraft:chest' } }, { pos: [1, 0, 0], state: 1 }, { pos: [2, 0, 0], state: 1, nbt: { a: 1 } }], entities: [] });
it('replaces in structures of the game', async () => {
	const plain = await check(nbt(chest()), 'chest', 'dirt');
	expect(plain.after).toEqual(['dirt', 'stone', 'stone']);
	expect(plain.text).not.toContain('minecraft:chest');
	expect(plain.text).toContain('a:1');
	const kept = await check(nbt(chest()), 'chest', 'trapped_chest');
	expect(kept.after[0]).toBe('trapped_chest facing=east');
	expect(kept.text).toContain('nbt');
	expect((await check(nbt(chest()), 'stone', 'oak_log[axis=x]')).after[1]).toBe('oak_log axis=x');
	expect(replaceBlocks(nbt(chest()), 'gold_block', parseState('dirt'))).toBeUndefined();
	const many = nbt({ size: [1, 1, 1], palettes: [[{ id: 'minecraft:oak_log', properties: { axis: 'x' } }], [{ id: 'minecraft:oak_log' }]], blocks: [{ pos: [0, 0, 0], state: 0 }] });
	expect((await check(many, 'oak_log', 'birch_log')).text.match(/birch_log/g)).toHaveLength(2);
});
it('replaces in schematics, where names can fall together', async () => {
	const root = () => nbt({ Width: 4, Height: 1, Length: 1, PaletteMax: 4, Palette: { 'minecraft:stone': 0, 'minecraft:oak_stairs[facing=east]': 1, 'minecraft:oak_stairs[facing=west]': 2, 'minecraft:air': 200 }, BlockData: array('byteArray', packVarints([1, 2, 0, 200])), BlockEntities: [{ Pos: array('intArray', Int32Array.of(1, 0, 0)), Id: 'x' }, { Pos: array('intArray', Int32Array.of(2, 0, 0)), Id: 'y' }] });
	const flat = await check(root(), 'oak_stairs', 'stone');
	expect(flat.after).toEqual(['stone', 'stone', 'stone', 'air']);
	expect(flat.text).toContain('PaletteMax:2');
	expect(flat.text).not.toContain('"x"');
	expect((await check(root(), 'oak_stairs', 'birch_stairs')).after).toEqual(['birch_stairs facing=east', 'birch_stairs facing=west', 'stone', 'air']);
	const inner = nbt({ Schematic: { Width: 2, Height: 1, Length: 1, Blocks: { Palette: { 'minecraft:dirt': 0, 'mod:a': 1 }, Data: array('byteArray', Int8Array.of(1, 0)) } } });
	expect((await check(inner, 'mod:a', 'air')).after).toEqual(['air', 'dirt']);
});
it('replaces in Litematica and Bedrock files', async () => {
	const region = (x: number, name: string) => ({ Position: { x, y: 0, z: 0 }, Size: { x: -2, y: 1, z: 1 }, BlockStatePalette: [{ Name: 'minecraft:air' }, { Name: name }], BlockStates: array('longArray', BigInt64Array.of(0b0101n)), TileEntities: [{ x: 0, y: 0, z: 0, id: 'q' }] });
	const lite = await check(nbt({ Metadata: {}, Regions: { a: region(1, 'minecraft:barrel'), b: region(3, 'minecraft:stone') } }), 'barrel', 'dirt');
	expect(lite.after).toEqual(['dirt', 'dirt', 'stone', 'stone']);
	expect(lite.text.match(/id:/g)).toHaveLength(1);
	const bedrock = nbt({ size: [2, 1, 1], structure: { block_indices: [[0, 1], [-1, -1]], palette: { default: { block_palette: [{ name: 'minecraft:chest', states: { facing_direction: 2 }, version: 7 }, { name: 'minecraft:stone', states: {}, version: 7 }], block_position_data: { 0: { a: 1 }, 1: { b: 1 } } } } } });
	const done = await check(bedrock, 'chest', 'lever[open_bit=true,n=3]');
	expect(done.after).toEqual(['lever open_bit=1 n=3', 'stone']);
	expect([done.text.includes('version:7'), done.text.includes('a:1'), done.text.includes('b:1'), done.text.includes('open_bit:1b')]).toEqual([true, false, true, true]);
});
it('knows which blocks stand alike', () => {
	expect([alike('oak_stairs', 'stone_stairs'), alike('oak_log', 'crimson_stem'), alike('oak_sign', 'oak_wall_sign'), alike('oak_log', 'mushroom_stem'), alike('dirt', 'stone'), alike('chest', 'trapped_chest'), alike('oak_fence', 'oak_fence_gate')]).toEqual([true, true, false, false, false, true, false]);
});

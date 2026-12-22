import { describe, expect, it } from 'vitest';
import { unzip } from '../vscode/unzip';
import { checkPack, placeholders } from './check';
import { rangeLabel, readMeta, writeMeta } from './formats';
import { zip } from './zip';

function png(width: number, height: number): Uint8Array {
	const b = new Uint8Array(24);
	const v = new DataView(b.buffer);
	v.setUint32(0, 0x89504e47);
	v.setUint32(16, width);
	v.setUint32(20, height);
	return b;
}
const check = (files: Record<string, unknown>) =>
	checkPack({
		files: Object.keys(files),
		text: async (p) => (typeof files[p] === 'string' ? (files[p] as string) : JSON.stringify(files[p])),
		head: async (p) => files[p] as Uint8Array
	});
const base = { 'pack.mcmeta': { pack: { pack_format: 34, description: '' } }, 'pack.png': png(1, 1) };
const messages = async (files: Record<string, unknown>) => (await check({ ...base, ...files })).issues.map((i) => `${i.level} ${i.path}: ${i.message}`);

describe('checkPack', () => {
	it('has nothing to say about a sound pack, and counts what the game must bring', async () => {
		const report = await check({
			...base,
			'assets/my/blockstates/lamp.json': { variants: { '': [{ model: 'my:block/lamp' }] } },
			'assets/my/models/block/lamp.json': { parent: 'block/cube_all', textures: { all: 'my:block/lamp', particle: '#all' } },
			'assets/my/textures/block/lamp.png': png(16, 16),
			'assets/my/items/lamp.json': { model: { type: 'minecraft:condition', on_true: { type: 'model', model: 'my:block/lamp' }, on_false: { type: 'model', model: 'item/stick' } } }
		});
		expect(report.issues).toEqual([]);
		expect(report.fromGame).toBe(2);
		expect(report.namespaces).toEqual(['my']);
	});
	it('finds missing and misspelled files', async () => {
		const found = await messages({
			'assets/my/models/a.json': { parent: 'my:b', textures: { x: 'my:item/x', y: 'my:item/y' }, overrides: [{ model: 'my:c' }] },
			'assets/my/textures/item/Y.png': png(16, 16),
			'assets/my/sounds.json': { hit: { sounds: ['my:hit', { name: 'my:gone', type: 'event' }] } },
			'assets/my/font/f.json': { providers: [{ type: 'bitmap', file: 'my:font/f.png' }] },
			'assets/my/blockstates/z.json': { multipart: [{ apply: { model: 'my:z' } }] }
		});
		for (const part of ['model "my:b" is missing', 'model "my:c" is missing', 'texture "my:item/x" is missing', 'is there as "Y.png"', 'sound "my:hit" is missing', '"my:gone", which does not exist', 'textures/font/f.png', 'model "my:z" is missing', 'only reads names with a to z'])
			expect(found.some((m) => m.startsWith('error') && m.includes(part)), part).toBe(true);
	});
	it('finds broken files, texts and animations', async () => {
		const found = await messages({
			'assets/my/models/a.json': '{ "parent": ',
			'assets/my/lang/en_us.json': { a: 'Hi %s', b: 'x' },
			'assets/my/lang/nl_nl.json': { a: 'Hoi' },
			'assets/my/textures/block/fire.png': png(16, 64),
			'assets/my/textures/block/fake.png': new Uint8Array(30),
			'assets/my/textures/gui/x.png.mcmeta': {}
		});
		for (const part of ['error assets/my/models/a.json: Cannot be read', '1 of 2 texts', 'other placeholders', 'looks animated', 'not a PNG', 'no texture for these settings']) expect(found.some((m) => m.includes(part)), part).toBe(true);
		expect((await check({})).issues[0]!.message).toContain('no pack.mcmeta');
	});
	it('compares placeholders in any order', () => {
		expect(placeholders('%2$s of %1$s, 5%%')).toBe(placeholders('%1$s %2$s'));
	});
});

describe('pack.mcmeta', () => {
	it('reads all ways to give formats', () => {
		const range = (pack: unknown) => {
			const m = readMeta({ pack });
			return m && [m.from, m.to];
		};
		expect(range({ pack_format: 15 })).toEqual([15, 15]);
		expect(range({ pack_format: 15, supported_formats: [15, 18] })).toEqual([15, 18]);
		expect(range({ pack_format: 15, supported_formats: { min_inclusive: 15, max_inclusive: 34 } })).toEqual([15, 34]);
		expect(range({ min_format: [69, 0], max_format: 75 })).toEqual([69, 75]);
		expect(range({})).toBeUndefined();
	});
	it('writes the fields each version needs and keeps the rest', () => {
		const write = (from: number, to: number) => writeMeta({ pack: { extra: 1 }, filter: 2 }, { description: 'd', from, to });
		expect(write(34, 34)).toEqual({ pack: { description: 'd', pack_format: 34, extra: 1 }, filter: 2 });
		expect(write(46, 34).pack).toEqual({ description: 'd', pack_format: 46, supported_formats: { min_inclusive: 34, max_inclusive: 46 }, extra: 1 });
		expect(write(34, 75).pack).toEqual({ description: 'd', pack_format: 34, supported_formats: { min_inclusive: 34, max_inclusive: 75 }, min_format: 34, max_format: 75, extra: 1 });
		expect(write(69, 75).pack).toEqual({ description: 'd', min_format: 69, max_format: 75, extra: 1 });
		expect(rangeLabel(32, 46)).toBe('1.20.5 to 1.21.4');
	});
});

it('writes a zip that can be read again', async () => {
	const long = new TextEncoder().encode('{"a": "é"}'.repeat(100));
	const blob = await zip([
		{ name: 'pack.mcmeta', bytes: async () => long },
		{ name: 'assets/é.png', bytes: async () => png(1, 2) }
	]);
	expect(blob.size).toBeLessThan(500);
	const back = await unzip(new Uint8Array(await blob.arrayBuffer()));
	expect([...back.keys()]).toEqual(['pack.mcmeta', 'assets/é.png']);
	expect(back.get('pack.mcmeta')).toEqual(long);
	expect(back.get('assets/é.png')).toEqual(png(1, 2));
});

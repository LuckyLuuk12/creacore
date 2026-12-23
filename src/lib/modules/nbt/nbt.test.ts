import { expect, it } from 'vitest';
import { adopt } from '#lib/modules/data-tree/node.ts';
import { looksLikeNbt, make, readAs, readNbt, toSnbt, under, writeNbt, type NbtFile, type NbtNode, type Type } from './nbt';

const tree = (entries: Record<string, NbtNode>): NbtNode => {
	const node = make('compound');
	for (const [key, value] of Object.entries(entries)) adopt(node, Object.assign(value, { key }));
	return node;
};
const list = (...items: NbtNode[]): NbtNode => {
	const node = make('list');
	items.forEach((item, key) => adopt(node, Object.assign(item, { key })));
	return node;
};
const sample = () =>
	tree({
		b: make('byte', '-1'),
		s: make('short', '-300'),
		i: make('int', '70000'),
		l: make('long', '9007199254740993'),
		f: make('float', '0.1'),
		d: make('double', '-0.1'),
		t: make('string', 'h\u00e9 \u{1f600} \0'),
		ba: make('byteArray', Int8Array.of(1, -2)),
		ia: make('intArray', Int32Array.of(1, -2)),
		la: make('longArray', BigInt64Array.of(1n, -(2n ** 62n))),
		list: list(tree({ x: make('int', '1') }), tree({})),
		empty: make('list')
	});

it('writes and reads every kind of value', async () => {
	for (const file of [
		{ packing: 'gzip', little: false },
		{ packing: 'deflate', little: false },
		{ packing: 'none', little: false },
		{ packing: 'none', little: true },
		{ packing: 'none', little: true, header: 10 }
	] as Omit<NbtFile, 'root' | 'name'>[]) {
		const bytes = await writeNbt({ ...file, root: sample(), name: 'n' });
		expect(looksLikeNbt(bytes)).toBe(true);
		const back = await readNbt(bytes);
		expect(back).toMatchObject({ ...file, name: 'n' });
		expect(toSnbt(back.root)).toBe(toSnbt(sample()));
		expect(await writeNbt(back)).toEqual(bytes);
	}
	expect(toSnbt(sample())).toContain('f:0.1f,d:-0.1d');
});
it('refuses what is no NBT', async () => {
	await expect(readNbt(new Uint8Array(20))).rejects.toThrow();
	await expect(readNbt(Uint8Array.of(0x1f, 0x8b, 1, 2, 3))).rejects.toThrow('damaged');
	const whole = await writeNbt({ root: sample(), name: '', packing: 'none', little: false });
	for (let n = 0; n < whole.length; n += 3) await expect(readNbt(whole.subarray(0, n)), String(n)).rejects.toThrow();
	// A list that says to be longer than the file.
	await expect(readNbt(Uint8Array.of(10, 0, 0, 9, 0, 1, 97, 1, 0x7f, 0xff, 0xff, 0xff, 0, 0))).rejects.toThrow('too early');
});
it('checks typed values', () => {
	const read = (type: Type, text: string) => {
		try {
			const v = readAs(type, text);
			return typeof v === 'string' ? v : [...v].join();
		} catch {
			return 'no';
		}
	};
	expect([read('byte', '127'), read('byte', '128'), read('byte', 'true'), read('int', '1.5'), read('long', '9223372036854775807'), read('long', '9223372036854775808'), read('float', '0.1f'), read('double', 'x'), read('intArray', '[I; 1, 2 3]'), read('byteArray', '300')]).toEqual(['127', 'no', '1', 'no', '9223372036854775807', 'no', '0.1', 'no', '1,2,3', 'no']);
	expect(under(sample(), 'list', 0, 'x')?.value).toBe('1');
});

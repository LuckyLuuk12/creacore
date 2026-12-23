import { expect, it, vi } from 'vitest';
import { make, toSnbt, under, writeNbt, type NbtNode } from './nbt';

let stored = new Uint8Array();
vi.mock('#lib/app/native-project.ts', () => ({ statPath: async () => ({ size: stored.length, modified: 1 }), readBytes: async () => stored.slice().buffer, writeBytes: async (_: string, b: Uint8Array) => void (stored = b.slice()) }));

it('changes, undoes and saves', async () => {
	stored = new Uint8Array(await writeNbt({ root: make('compound'), name: '', packing: 'gzip', little: false }));
	const { NbtModel } = await import('./nbt-model.svelte');
	const m = new NbtModel('x');
	await m.load();
	const now = () => toSnbt(m.root!);
	const at = (...keys: (string | number)[]) => under(m.root, ...keys) as NbtNode;
	m.act({ do: 'add', parent: m.root!, key: 'items', value: [], type: 'list' });
	m.act({ do: 'add', parent: at('items'), value: {}, type: 'compound' });
	m.act({ do: 'add', parent: at('items', 0), key: 'n', value: 0, type: 'byte' });
	m.act({ do: 'set', node: at('items', 0, 'n'), value: '5' });
	m.act({ do: 'duplicate', node: at('items', 0) });
	m.act({ do: 'rename', node: at('items', 1, 'n'), key: 'm' });
	expect(now()).toBe('{items:[{n:5b},{m:5b}]}');
	expect(() => m.act({ do: 'set', node: at('items', 0, 'n'), value: '500' })).toThrow('does not fit');
	expect(() => m.act({ do: 'add', parent: at('items'), value: 0, type: 'int' })).toThrow('one kind');
	expect(m.dirty).toBe(true);
	await m.save();
	expect(m.dirty).toBe(false);
	m.act({ do: 'remove', node: at('items', 0) });
	expect([now(), at('items', 0).key]).toEqual(['{items:[{m:5b}]}', 0]);
	while (m.step(true));
	expect([now(), m.dirty]).toEqual(['{}', true]);
	for (let i = 0; i < 6; i++) m.step(false);
	expect([now(), m.dirty]).toEqual(['{items:[{n:5b},{m:5b}]}', false]);
	await m.load(true);
	expect(now()).toBe('{items:[{n:5b},{m:5b}]}');
});

import { expect, it } from 'vitest';
import { HexModel, indexOfBytes, READINGS, readOffset, readPattern } from './hex-model.svelte';

it('finds bytes', () => {
	const bytes = Uint8Array.from([1, 2, 1, 2, 3, 1, 2]);
	expect(indexOfBytes(bytes, Uint8Array.from([1, 2, 3]))).toBe(2);
	expect(indexOfBytes(bytes, Uint8Array.from([1, 2]), true)).toBe(5);
	expect(indexOfBytes(bytes, Uint8Array.from([9]))).toBe(-1);
	expect(indexOfBytes(bytes, Uint8Array.from([2, 2]), true)).toBe(-1);
});
it('reads what is typed', () => {
	expect([...readPattern('4D 5a')!]).toEqual([0x4d, 0x5a]);
	expect([...readPattern('0x4D5A')!]).toEqual([0x4d, 0x5a]);
	expect(new TextDecoder().decode(readPattern('cafe')!)).toBe('cafe');
	expect([...readPattern('cafe', 'hex')!]).toEqual([0xca, 0xfe]);
	expect(readPattern('xyz', 'hex')).toBeUndefined();
	expect([readOffset('1F0', 0), readOffset('0x10', 0), readOffset('#16', 0), readOffset('+10', 5), readOffset('-1', 5), readOffset('zz', 0)]).toEqual([496, 16, 16, 21, 4, undefined]);
});
it('writes and undoes', () => {
	const model = new HexModel('x', 10);
	model.write(8, [1, 2, 3]);
	expect([...model.edits]).toEqual([[8, 1], [9, 2]]);
	model.write(8, [7]);
	model.write(8, [9], true);
	expect(model.undo()).toBe(8);
	expect(model.edits.get(8)).toBe(1);
	expect(model.redo()).toBe(8);
	expect(model.edits.get(8)).toBe(9);
	model.undo();
	model.undo();
	expect(model.dirty).toBe(false);
});
it('reads and writes values', () => {
	for (const [id, text] of [['Int16', '-2'], ['Uint32', '4000000000'], ['Int64', '-9007199254740993'], ['Float32', '1.5'], ['Float64', '0.1'], ['bits', '00000101']] as const) {
		const r = READINGS.find((x) => x.id === id)!;
		const view = new DataView(new ArrayBuffer(r.size));
		r.write!(view, text, false);
		expect(r.read(view, false)).toBe(text);
	}
	expect(() => READINGS[0]!.write!(new DataView(new ArrayBuffer(1)), '200', true)).toThrow();
});

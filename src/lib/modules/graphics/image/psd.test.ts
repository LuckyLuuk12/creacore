import { expect, it } from 'vitest';
import { readPsd, unpackBits } from './psd';

const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const block = (key: string, data: number[]) => [...text('8BIM'), ...text(key), ...u32(data.length), ...data];

interface L { name: string; rect: [number, number, number, number]; planes?: Record<number, number[]>; opacity?: number; hidden?: boolean; section?: number; mask?: number[]; blend?: string }
function layerRecord(l: L) {
	const [x, y, w, h] = l.rect;
	const planes = Object.entries(l.planes ?? {}).map(([id, data]) => [Number(id), [...u16(0), ...data]] as const);
	const extra = [...u32(l.mask?.length ?? 0), ...(l.mask ?? []), ...u32(0), 0, 0, 0, 0, ...block('luni', [...u32(l.name.length), ...[...l.name].flatMap((c) => u16(c.charCodeAt(0)))]), ...(l.section ? block('lsct', u32(l.section)) : [])];
	return {
		head: [...u32(y), ...u32(x), ...u32(y + h), ...u32(x + w), ...u16(planes.length), ...planes.flatMap(([id, d]) => [...u16(id), ...u32(d.length)]), ...text('8BIM'), ...text(l.blend ?? 'norm'), l.opacity ?? 255, 0, l.hidden ? 2 : 0, 0, ...u32(extra.length), ...extra],
		data: planes.flatMap(([, d]) => d)
	};
}
function psd(layers: L[], merged: number[], channels = 3, depth = 8) {
	const records = layers.map(layerRecord);
	const info = [...u16(layers.length), ...records.flatMap((r) => r.head), ...records.flatMap((r) => r.data)];
	const section = layers.length ? [...u32(info.length), ...info, ...u32(0)] : [];
	return Uint8Array.from([...text('8BPS'), ...u16(1), 0, 0, 0, 0, 0, 0, ...u16(channels), ...u32(1), ...u32(2), ...u16(depth), ...u16(3), ...u32(0), ...u32(0), ...u32(section.length), ...section, ...merged]);
}

it('reads layers with folders, masks and opacity', () => {
	const file = psd(
		[
			{ name: 'Back', rect: [0, 0, 2, 1], planes: { 0: [1, 2], 1: [3, 4], 2: [5, 6] } },
			{ name: 'end', rect: [0, 0, 0, 0], section: 3 },
			{ name: 'Héro', rect: [1, 0, 1, 1], planes: { [-1]: [200], 0: [9], 1: [8], 2: [7], [-2]: [51] }, opacity: 51, blend: 'mul ', mask: [...u32(0), ...u32(1), ...u32(1), ...u32(2), 0, 0, 0, 0] },
			{ name: 'Folder', rect: [0, 0, 0, 0], section: 1, hidden: true, opacity: 128 }
		],
		[]
	);
	const { layers, simplified, width, height } = readPsd(file);
	expect([width, height, simplified]).toEqual([2, 1, ['blend modes']]);
	expect(layers.map((l) => [l.name, l.path, l.visible, Number(l.opacity.toFixed(2)), l.x, [...l.data]])).toEqual([
		['Back', [], true, 1, 0, [1, 3, 5, 255, 2, 4, 6, 255]],
		['Héro', ['Folder'], false, 0.1, 1, [9, 8, 7, 40]]
	]);
	// Too many layers for the memory: the merged picture.
	expect(() => readPsd(file, 1)).toThrow(/cut off/);
});

it('reads the merged picture and refuses what it cannot show', () => {
	const packed = [...u16(1), ...u16(2), ...u16(3), ...u16(2), 255, 7, 1, 1, 2, 255, 9];
	expect([...readPsd(psd([], packed)).merged!]).toEqual([7, 1, 9, 255, 7, 2, 9, 255]);
	expect(() => readPsd(psd([], packed, 3, 16))).toThrow(/8-bit/);
	expect(() => readPsd(psd([], packed.slice(0, 9)))).toThrow(/cut off/);
	expect(() => readPsd(Uint8Array.from(text('GIF89a')))).toThrow(/not a Photoshop/);
	const out = new Uint8Array(5);
	unpackBits(Uint8Array.from([254, 4, 128, 1, 5, 6]), out);
	expect([...out]).toEqual([4, 4, 4, 5, 6]);
});

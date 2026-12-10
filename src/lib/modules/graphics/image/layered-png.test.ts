import { describe, expect, it } from 'vitest';
import { crc32, embedLayers, extractLayers, LAYER_CHUNK, pngChunks } from './layered-png';

function chunk(type: string, data: number[]): number[] {
	const body = [...type].map((c) => c.charCodeAt(0)).concat(data);
	const crc = crc32(new Uint8Array(body));
	const length = data.length;
	return [length >>> 24, (length >>> 16) & 255, (length >>> 8) & 255, length & 255, ...body, crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255];
}

/** A PNG-shaped file: only the chunk structure matters here. */
function png(idat: number[]): Uint8Array {
	return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]), ...chunk('IDAT', idat), ...chunk('IEND', [])]);
}

const info = {
	width: 2,
	height: 2,
	active: 3,
	transparent: true,
	layers: [
		{ id: 1, name: 'Image', visible: true, opacity: 1 },
		{ id: 3, name: 'Sketch', visible: false, opacity: 0.5 }
	]
};

describe('layered PNG', () => {
	it('computes the standard CRC-32', () => {
		expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
	});

	it('keeps the layers and stays a valid PNG ending in IEND', () => {
		const flat = png([1, 2, 3, 4]);
		const out = embedLayers(flat, info, [new Uint8Array([9, 9]), new Uint8Array([7, 7, 7])]);
		const chunks = pngChunks(out)!;
		expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'IDAT', LAYER_CHUNK, 'IEND']);
		const back = extractLayers(out)!;
		expect(back.info).toEqual(info);
		expect(back.layers.map((l) => [...l])).toEqual([
			[9, 9],
			[7, 7, 7]
		]);
	});

	it('replaces an older layer chunk instead of adding a second one', () => {
		const once = embedLayers(png([1, 2]), info, [new Uint8Array([1]), new Uint8Array([2])]);
		const twice = embedLayers(once, info, [new Uint8Array([3]), new Uint8Array([4])]);
		expect(pngChunks(twice)!.filter((c) => c.type === LAYER_CHUNK)).toHaveLength(1);
		expect(extractLayers(twice)!.layers.map((l) => [...l])).toEqual([[3], [4]]);
	});

	it('ignores the layers once another program changed the image data', () => {
		const out = embedLayers(png([1, 2, 3, 4]), info, [new Uint8Array([9]), new Uint8Array([8])]);
		// Another editor re-encodes the pixels but copies the unknown chunk.
		const chunks = pngChunks(out)!;
		const layerChunk = chunks.find((c) => c.type === LAYER_CHUNK)!;
		const copied = out.slice(layerChunk.offset, layerChunk.data + layerChunk.length + 4);
		const edited = png([5, 6, 7, 8]);
		const end = edited.length - 12;
		const tampered = new Uint8Array([...edited.slice(0, end), ...copied, ...edited.slice(end)]);
		expect(pngChunks(tampered)).toBeDefined();
		expect(extractLayers(tampered)).toBeUndefined();
	});

	it('ignores damaged or missing layer data', () => {
		const out = embedLayers(png([1]), info, [new Uint8Array([9]), new Uint8Array([8])]);
		const damaged = out.slice();
		damaged[damaged.length - 20] = damaged[damaged.length - 20]! ^ 0xff;
		expect(extractLayers(damaged)).toBeUndefined();
		expect(extractLayers(png([1]))).toBeUndefined();
		expect(extractLayers(new Uint8Array([1, 2, 3]))).toBeUndefined();
	});
});

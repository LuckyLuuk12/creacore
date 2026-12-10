import { fnv1a } from '#lib/app/undo-history.ts';

/**
 * Layered PNG: an ordinary PNG of the merged image with the separate layers
 * in one extra chunk. Every other program shows the merged image; CreaCore
 * reads the layers back. The chunk name `crLY` is ancillary (viewers may
 * skip it), private, and unsafe to copy, so editors that change the pixels
 * drop it. The chunk also holds a hash of the image data it was written
 * with: when another program re-encodes the pixels but keeps the chunk, the
 * layers no longer match and are ignored.
 */
export const LAYER_CHUNK = 'crLY';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Largest chunk the PNG format allows. */
const MAX_CHUNK = 0x7fffffff;

export interface LayerRecord {
	id: number;
	name: string;
	visible: boolean;
	opacity: number;
}

export interface LayeredInfo {
	width: number;
	height: number;
	/** Id of the layer that was selected. */
	active: number;
	transparent: boolean;
	/** Bottom layer first. */
	layers: LayerRecord[];
}

interface Header extends LayeredInfo {
	v: 1;
	/** Hash of the merged image's IDAT data. */
	idat: string;
	/** Byte length of each layer's PNG, in the order of `layers`. */
	lengths: number[];
}

interface Chunk {
	type: string;
	/** Offset of the chunk's length field. */
	offset: number;
	/** Offset and length of the chunk's data. */
	data: number;
	length: number;
}

let crcTable: Uint32Array | undefined;

export function crc32(bytes: Uint8Array): number {
	if (!crcTable) {
		crcTable = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			crcTable[n] = c >>> 0;
		}
	}
	let c = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** The chunks of a PNG, or undefined when the bytes are not a well formed PNG. */
export function pngChunks(png: Uint8Array): Chunk[] | undefined {
	if (png.length < 8 || SIGNATURE.some((b, i) => png[i] !== b)) return undefined;
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	const chunks: Chunk[] = [];
	let offset = 8;
	while (offset + 12 <= png.length) {
		const length = view.getUint32(offset);
		const type = String.fromCharCode(png[offset + 4]!, png[offset + 5]!, png[offset + 6]!, png[offset + 7]!);
		if (offset + 12 + length > png.length) return undefined;
		chunks.push({ type, offset, data: offset + 8, length });
		offset += 12 + length;
		if (type === 'IEND') return chunks;
	}
	return undefined;
}

function idatHash(png: Uint8Array, chunks: Chunk[]): string {
	const parts = chunks.filter((c) => c.type === 'IDAT');
	const all = new Uint8Array(parts.reduce((n, c) => n + c.length, 0));
	let at = 0;
	for (const c of parts) {
		all.set(png.subarray(c.data, c.data + c.length), at);
		at += c.length;
	}
	return `${fnv1a(all)}-${all.length}`;
}

/**
 * `png` (the merged image) with the layers added. `layerPngs` holds each
 * layer as PNG, in the order of `info.layers`.
 */
export function embedLayers(png: Uint8Array, info: LayeredInfo, layerPngs: Uint8Array[]): Uint8Array {
	const chunks = pngChunks(png);
	const end = chunks?.find((c) => c.type === 'IEND');
	if (!chunks || !end) throw new Error('Not a PNG image');
	if (layerPngs.length !== info.layers.length) throw new Error('Every layer needs its image');
	const header: Header = { v: 1, ...info, idat: idatHash(png, chunks), lengths: layerPngs.map((p) => p.length) };
	const json = new TextEncoder().encode(JSON.stringify(header));
	const dataLength = 4 + json.length + layerPngs.reduce((n, p) => n + p.length, 0);
	if (dataLength > MAX_CHUNK) throw new Error('The layers are too large to keep in one PNG; merge some of them first');

	// Chunks before IEND (dropping an older layer chunk), the layer chunk, then IEND.
	const kept = chunks.filter((c) => c.type !== LAYER_CHUNK && c.type !== 'IEND');
	const keptLength = kept.reduce((n, c) => n + 12 + c.length, 0);
	const out = new Uint8Array(8 + keptLength + 12 + dataLength + 12);
	const view = new DataView(out.buffer);
	out.set(SIGNATURE, 0);
	let at = 8;
	for (const c of kept) {
		out.set(png.subarray(c.offset, c.offset + 12 + c.length), at);
		at += 12 + c.length;
	}
	view.setUint32(at, dataLength);
	const typed = at + 4;
	for (let i = 0; i < 4; i++) out[typed + i] = LAYER_CHUNK.charCodeAt(i);
	let data = typed + 4;
	view.setUint32(data, json.length);
	out.set(json, data + 4);
	data += 4 + json.length;
	for (const p of layerPngs) {
		out.set(p, data);
		data += p.length;
	}
	view.setUint32(data, crc32(out.subarray(typed, data)));
	at = data + 4;
	out.set(png.subarray(end.offset, end.offset + 12), at);
	return out;
}

/**
 * The layers kept in a PNG by `embedLayers`, or undefined when it has none
 * or they no longer match the image (it was edited elsewhere).
 */
export function extractLayers(png: Uint8Array): { info: LayeredInfo; layers: Uint8Array[] } | undefined {
	const chunks = pngChunks(png);
	const chunk = chunks?.find((c) => c.type === LAYER_CHUNK);
	if (!chunks || !chunk || chunk.length < 4) return undefined;
	if (crc32(png.subarray(chunk.offset + 4, chunk.data + chunk.length)) !== new DataView(png.buffer, png.byteOffset).getUint32(chunk.data + chunk.length)) return undefined;
	const view = new DataView(png.buffer, png.byteOffset + chunk.data, chunk.length);
	const jsonLength = view.getUint32(0);
	if (4 + jsonLength > chunk.length) return undefined;
	let header: Header;
	try {
		header = JSON.parse(new TextDecoder().decode(png.subarray(chunk.data + 4, chunk.data + 4 + jsonLength)));
	} catch {
		return undefined;
	}
	if (header?.v !== 1 || !Array.isArray(header.layers) || !Array.isArray(header.lengths) || header.layers.length !== header.lengths.length || !header.layers.length) return undefined;
	if (header.idat !== idatHash(png, chunks)) return undefined;
	const layers: Uint8Array[] = [];
	let at = chunk.data + 4 + jsonLength;
	for (const length of header.lengths) {
		if (!Number.isInteger(length) || length < 0 || at + length > chunk.data + chunk.length) return undefined;
		layers.push(png.slice(at, at + length));
		at += length;
	}
	const records = header.layers.map((l, i) => ({
		id: Number.isInteger(l?.id) ? l.id : i + 1,
		name: typeof l?.name === 'string' ? l.name : `Layer ${i + 1}`,
		visible: l?.visible !== false,
		opacity: typeof l?.opacity === 'number' ? Math.max(0, Math.min(1, l.opacity)) : 1
	}));
	if (new Set(records.map((r) => r.id)).size !== records.length) return undefined;
	return {
		info: { width: header.width, height: header.height, active: header.active, transparent: header.transparent !== false, layers: records },
		layers
	};
}

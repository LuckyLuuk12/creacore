/** Reads what a font file says about itself: names, characters and variable axes. */

export interface FontAxis {
	tag: string;
	min: number;
	default: number;
	max: number;
}
export interface FontInfo {
	family?: string;
	style?: string;
	version?: string;
	designer?: string;
	license?: string;
	glyphs?: number;
	/** Characters the font has, or undefined when the file does not tell (woff2). */
	characters?: number[];
	axes: FontAxis[];
}

type Tables = Map<string, DataView>;
const tag = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
	return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
}

async function tablesOf(buffer: ArrayBuffer): Promise<Tables> {
	const v = new DataView(buffer);
	const out: Tables = new Map();
	const kind = tag(v, 0);
	if (kind === 'wOFF') {
		const count = v.getUint16(12);
		for (let i = 0; i < count; i++) {
			const e = 44 + i * 20;
			const [name, at, packed, size] = [tag(v, e), v.getUint32(e + 4), v.getUint32(e + 8), v.getUint32(e + 12)];
			if (!['name', 'cmap', 'fvar', 'maxp'].includes(name)) continue;
			const part = new Uint8Array(buffer, at, packed);
			out.set(name, packed < size ? new DataView(await inflate(part)) : new DataView(buffer, at, size));
		}
		return out;
	}
	if (kind === 'wOF2') return out;
	// A collection: its first font.
	const start = kind === 'ttcf' ? v.getUint32(12) : 0;
	const count = v.getUint16(start + 4);
	for (let i = 0; i < count; i++) {
		const e = start + 12 + i * 16;
		out.set(tag(v, e), new DataView(buffer, v.getUint32(e + 8), v.getUint32(e + 12)));
	}
	return out;
}

function names(v: DataView): Map<number, string> {
	const out = new Map<number, string>();
	const strings = v.getUint16(4);
	for (let i = 0; i < v.getUint16(2); i++) {
		const e = 6 + i * 12;
		const [platform, language, id, length, offset] = [v.getUint16(e), v.getUint16(e + 4), v.getUint16(e + 6), v.getUint16(e + 8), v.getUint16(e + 10)];
		const bytes = new Uint8Array(v.buffer, v.byteOffset + strings + offset, length);
		if (platform === 3 || platform === 0) {
			// English wins over other languages.
			if (out.has(id) && language !== 0x409) continue;
			out.set(id, new TextDecoder('utf-16be').decode(bytes));
		} else if (platform === 1 && !out.has(id)) out.set(id, new TextDecoder('macintosh').decode(bytes));
	}
	return out;
}

function characters(v: DataView): number[] {
	let best = -1;
	let rank = -1;
	for (let i = 0; i < v.getUint16(2); i++) {
		const [platform, encoding, at] = [v.getUint16(4 + i * 8), v.getUint16(6 + i * 8), v.getUint32(8 + i * 8)];
		const format = v.getUint16(at);
		if ((format !== 4 && format !== 12) || (platform === 3 && encoding === 0 && rank >= 0)) continue;
		if (format > rank) [best, rank] = [at, format];
	}
	const out: number[] = [];
	if (rank === 12) {
		const groups = v.getUint32(best + 12);
		for (let i = 0; i < groups; i++) {
			const e = best + 16 + i * 12;
			for (let c = v.getUint32(e), end = Math.min(v.getUint32(e + 4), 0x10ffff); c <= end && out.length < 100_000; c++) out.push(c);
		}
	} else if (rank === 4) {
		const segments = v.getUint16(best + 6) / 2;
		const [ends, starts, deltas, offsets] = [best + 14, best + 16 + segments * 2, best + 16 + segments * 4, best + 16 + segments * 6];
		for (let i = 0; i < segments; i++) {
			const [end, start, delta, offset] = [v.getUint16(ends + i * 2), v.getUint16(starts + i * 2), v.getUint16(deltas + i * 2), v.getUint16(offsets + i * 2)];
			for (let c = start; c <= end && c !== 0xffff; c++) {
				const glyph = offset ? v.getUint16(offsets + i * 2 + offset + (c - start) * 2) : (c + delta) & 0xffff;
				if (glyph) out.push(c);
			}
		}
	}
	return out;
}

export async function readFont(buffer: ArrayBuffer): Promise<FontInfo> {
	const info: FontInfo = { axes: [] };
	const tables = await tablesOf(buffer);
	/** One damaged table must not hide the rest. */
	const read = (name: string, use: (v: DataView) => void) => {
		const table = tables.get(name);
		try {
			if (table) use(table);
		} catch (error) {
			if (!(error instanceof RangeError)) throw error;
		}
	};
	read('name', (v) => {
		const n = names(v);
		info.family = n.get(16) ?? n.get(1);
		info.style = n.get(17) ?? n.get(2);
		info.version = n.get(5);
		info.designer = n.get(9) ?? n.get(8);
		info.license = n.get(13) ?? n.get(14);
	});
	read('maxp', (v) => (info.glyphs = v.getUint16(4)));
	read('cmap', (v) => (info.characters = characters(v)));
	read('fvar', (v) => {
		const [at, count, size] = [v.getUint16(4), v.getUint16(8), v.getUint16(10)];
		for (let i = 0; i < count; i++) {
			const e = at + i * size;
			info.axes.push({ tag: tag(v, e), min: v.getInt32(e + 4) / 65536, default: v.getInt32(e + 8) / 65536, max: v.getInt32(e + 12) / 65536 });
		}
	});
	return info;
}

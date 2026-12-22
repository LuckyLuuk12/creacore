/**
 * Reads Photoshop files (.psd and .psb): the layers as Photoshop drew them,
 * or the merged picture when there are none. Independent of the DOM.
 * Text and shapes arrive as pixels. Blend modes, effects, clipping and
 * adjustment layers are not applied; `simplified` says when a file has them.
 */

export interface PsdLayer {
	name: string;
	/** Folders the layer is in, outermost first. */
	path: string[];
	visible: boolean;
	/** 0 to 1, with the opacity of its folders. */
	opacity: number;
	x: number;
	y: number;
	width: number;
	height: number;
	data: Uint8ClampedArray;
}
export interface Psd {
	width: number;
	height: number;
	/** Bottom layer first. Empty when the file has only a merged picture. */
	layers: PsdLayer[];
	merged?: Uint8ClampedArray;
	/** Names of things in the file that are not shown the same way. */
	simplified: string[];
}

const MAX_SIDE = 16384;
const MODES: Record<number, string> = { 1: 'greyscale', 3: 'RGB' };

class Reader {
	at = 0;
	readonly view: DataView;
	constructor(readonly bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}
	need(n: number): number {
		const from = this.at;
		if (n < 0 || from + n > this.bytes.length) throw new Error('The Photoshop file is cut off');
		this.at += n;
		return from;
	}
	u8 = () => this.view.getUint8(this.need(1));
	u16 = () => this.view.getUint16(this.need(2));
	i16 = () => this.view.getInt16(this.need(2));
	u32 = () => this.view.getUint32(this.need(4));
	i32 = () => this.view.getInt32(this.need(4));
	/** A length: 8 bytes in some places of large files (.psb). */
	size(large: boolean): number {
		return large ? this.u32() * 2 ** 32 + this.u32() : this.u32();
	}
	text(n: number): string {
		const from = this.need(n);
		return String.fromCharCode(...this.bytes.subarray(from, from + n));
	}
	take(n: number): Uint8Array {
		const from = this.need(n);
		return this.bytes.subarray(from, from + n);
	}
}

/** Run lengths as TIFF and Photoshop write them. */
export function unpackBits(from: Uint8Array, to: Uint8Array): void {
	for (let i = 0, o = 0; i < from.length && o < to.length; ) {
		const n = (from[i++]! << 24) >> 24;
		if (n >= 0) {
			const count = Math.min(n + 1, to.length - o, from.length - i);
			to.set(from.subarray(i, i + count), o);
			i += n + 1;
			o += count;
		} else if (n !== -128) {
			to.fill(from[i++] ?? 0, o, o + 1 - n);
			o += 1 - n;
		}
	}
}

const ZIP_NOT_READ = 'This file stores its layers in a way that is not supported';

/** One channel of `rows` rows, already past the compression word. */
function plane(r: Reader, compression: number, width: number, rows: number, lengths?: number[]): Uint8Array {
	const out = new Uint8Array(width * rows);
	if (compression === 0) out.set(r.take(out.length));
	else if (compression === 1) for (let y = 0; y < rows; y++) unpackBits(r.take(lengths![y]!), out.subarray(y * width, (y + 1) * width));
	else throw new Error(ZIP_NOT_READ);
	return out;
}

interface Mask {
	x: number;
	y: number;
	w: number;
	h: number;
	outside: number;
	disabled: boolean;
	data?: Uint8Array;
}
interface Entry extends Omit<PsdLayer, 'data' | 'path'> {
	channels: { id: number; length: number }[];
	/** 1 and 2 end a folder's list (its name and settings), 3 starts it. */
	section: number;
	mask?: Mask;
}

function rgba(planes: Map<number, Uint8Array>, count: number, grey: boolean): Uint8ClampedArray {
	const out = new Uint8ClampedArray(count * 4);
	const r = planes.get(0);
	const g = grey ? r : planes.get(1);
	const b = grey ? r : planes.get(2);
	const a = planes.get(-1);
	for (let i = 0, o = 0; i < count; i++, o += 4) {
		out[o] = r?.[i] ?? 0;
		out[o + 1] = g?.[i] ?? 0;
		out[o + 2] = b?.[i] ?? 0;
		out[o + 3] = a ? a[i]! : 255;
	}
	return out;
}

/** `maxBytes`: files whose layers need more memory open as one merged picture. */
export function readPsd(bytes: Uint8Array, maxBytes = 1.5e9): Psd {
	const r = new Reader(bytes);
	if (r.text(4) !== '8BPS') throw new Error('This is not a Photoshop file');
	const large = r.u16() === 2;
	r.need(6);
	const channels = r.u16();
	const height = r.u32();
	const width = r.u32();
	const depth = r.u16();
	const mode = r.u16();
	if (!MODES[mode] || depth !== 8) throw new Error(`Only 8-bit RGB and greyscale Photoshop files can be opened. Change this one in Photoshop under Image, Mode.`);
	if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) throw new Error('The picture is too large to open');
	r.take(r.u32());
	r.take(r.u32());

	const simplified = new Set<string>();
	const sectionLength = r.size(large);
	const sectionEnd = r.at + sectionLength;
	if (sectionEnd > bytes.length) throw new Error('The Photoshop file is cut off');
	const grey = mode === 1;
	let layers: PsdLayer[] = [];
	if (sectionLength && r.size(large)) {
		// A negative count means that the first extra channel is the merged transparency.
		const count = Math.abs(r.i16());
		const entries: Entry[] = [];
		for (let i = 0; i < count; i++) entries.push(readRecord(r, large, simplified));
		const pictures = entries.filter((e) => !e.section && e.width && e.height);
		if (pictures.length * width * height * 4 > maxBytes) simplified.add('its many layers, merged into one');
		else layers = readPixels(r, entries, grey, large);
	}
	const psd: Psd = { width, height, layers, simplified: [...simplified] };
	if (!layers.length) {
		r.at = sectionEnd;
		const compression = r.u16();
		const lengths = compression === 1 ? Array.from({ length: height * channels }, () => (large ? r.u32() : r.u16())) : undefined;
		const planes = new Map<number, Uint8Array>();
		const colors = grey ? 1 : 3;
		for (let c = 0; c < Math.min(channels, colors + 1); c++) planes.set(c === colors ? -1 : c, plane(r, compression, width, height, lengths?.slice(c * height, (c + 1) * height)));
		psd.merged = rgba(planes, width * height, grey);
	}
	return psd;
}

function readRecord(r: Reader, large: boolean, simplified: Set<string>): Entry {
	const [y, x, bottom, right] = [r.i32(), r.i32(), r.i32(), r.i32()];
	const w = right - x;
	const h = bottom - y;
	if (w < 0 || h < 0 || w > MAX_SIDE * 2 || h > MAX_SIDE * 2) throw new Error('A layer of the file has an impossible size');
	const channels = Array.from({ length: r.u16() }, () => ({ id: r.i16(), length: r.size(large) }));
	r.need(4);
	const blend = r.text(4);
	const opacity = r.u8() / 255;
	const clipping = r.u8();
	const flags = r.u8();
	r.need(1);
	const end = r.u32() + r.at;
	const entry: Entry = { name: '', x, y, width: w, height: h, visible: !(flags & 2), opacity, channels, section: 0 };
	const maskLength = r.u32();
	const maskEnd = r.at + maskLength;
	if (maskLength >= 18) {
		const [my, mx, mb, mr] = [r.i32(), r.i32(), r.i32(), r.i32()];
		const outside = r.u8();
		entry.mask = { x: mx, y: my, w: Math.max(0, mr - mx), h: Math.max(0, mb - my), outside, disabled: (r.u8() & 2) !== 0 };
	}
	r.at = maskEnd;
	r.take(r.u32());
	const nameLength = r.u8();
	entry.name = new TextDecoder('windows-1252').decode(r.take(nameLength));
	r.need((4 - ((nameLength + 1) % 4)) % 4);
	while (r.at + 12 <= end) {
		r.need(4);
		const key = r.text(4);
		const length = r.size(large && ['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD'].includes(key));
		const next = r.at + length;
		if (key === 'luni') entry.name = new TextDecoder('utf-16be').decode(r.take(Math.min(length - 4, r.u32() * 2))).replace(/\0+$/, '');
		else if (key === 'lsct') entry.section = r.u32();
		else if (key === 'lfx2' || key === 'lrFX') simplified.add('layer effects');
		else if (key === 'vmsk' || key === 'vsms') simplified.add('vector masks');
		else if (['levl', 'curv', 'hue2', 'brit', 'blnc', 'blwh', 'phfl', 'mixr', 'nvrt', 'post', 'thrs', 'selc', 'expA', 'vibA', 'grdm', 'clrL'].includes(key)) simplified.add('adjustment layers');
		r.at = next;
	}
	r.at = end;
	if (!entry.section) {
		if (blend !== 'norm') simplified.add('blend modes');
		if (clipping) simplified.add('clipping masks');
	}
	return entry;
}

function readPixels(r: Reader, entries: Entry[], grey: boolean, large: boolean): PsdLayer[] {
	const pixels = entries.map((e) => {
		const planes = new Map<number, Uint8Array>();
		for (const { id, length } of e.channels) {
			const end = r.at + length;
			const isMask = id === -2;
			const [w, h] = isMask ? [e.mask?.w ?? 0, e.mask?.h ?? 0] : [e.width, e.height];
			if (length > 2 && w && h && id >= -2) {
				const compression = r.u16();
				const lengths = compression === 1 ? Array.from({ length: h }, () => (large ? r.u32() : r.u16())) : undefined;
				const data = plane(r, compression, w, h, lengths);
				if (isMask && e.mask) e.mask.data = data;
				else planes.set(id, data);
			}
			r.at = end;
		}
		return planes;
	});
	// Layers are listed from the bottom up, so a folder's own entry comes after what is in it.
	const open: Entry[] = [];
	const layers: PsdLayer[] = [];
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i]!;
		if (e.section === 1 || e.section === 2) open.push(e);
		else if (e.section === 3) open.pop();
		else if (e.width && e.height && pixels[i]!.size) {
			const data = rgba(pixels[i]!, e.width * e.height, grey);
			const m = e.mask;
			if (m && !m.disabled)
				for (let y = 0, o = 3; y < e.height; y++)
					for (let x = 0; x < e.width; x++, o += 4) {
						const mx = e.x + x - m.x;
						const my = e.y + y - m.y;
						const v = m.data && mx >= 0 && my >= 0 && mx < m.w && my < m.h ? m.data[my * m.w + mx]! : m.outside;
						data[o] = Math.round((data[o]! * v) / 255);
					}
			layers.unshift({
				name: e.name,
				path: open.map((f) => f.name),
				visible: e.visible && open.every((f) => f.visible),
				opacity: open.reduce((n, f) => n * f.opacity, e.opacity),
				x: e.x,
				y: e.y,
				width: e.width,
				height: e.height,
				data
			});
		}
	}
	return layers;
}

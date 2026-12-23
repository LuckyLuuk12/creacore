import { patchFile, readPart, statPath } from '#lib/app/native-project.ts';

export const PAGE = 64 * 1024;
const KEPT = 256;

interface Step {
	at: number;
	/** Bytes as they were shown before; undefined where the file's own was. */
	before: (number | undefined)[];
	after: (number | undefined)[];
}

/** A file as bytes, read where it is looked at. Changes go over the bytes; the size stays. */
export class HexModel {
	size = $state(0);
	/** Goes up when something else can be shown. */
	version = $state(0);
	error = $state<string>();
	path = '';
	readOnly = false;
	edits = new Map<number, number>();
	#pages = new Map<number, Uint8Array | null>();
	#undo: Step[] = [];
	#redo: Step[] = [];

	constructor(path: string, size: number, edits?: [number, number][]) {
		this.path = path;
		this.size = size;
		if (edits) this.edits = new Map(edits.filter(([at, v]) => Number.isSafeInteger(at) && at >= 0 && at < size && v >= 0 && v < 256));
	}
	get dirty(): boolean {
		return this.edits.size > 0;
	}

	/** The byte at a place; undefined while it is read. */
	byte(at: number): number | undefined {
		const edit = this.edits.get(at);
		if (edit !== undefined) return edit;
		const index = Math.floor(at / PAGE);
		const page = this.#pages.get(index);
		if (page) return page[at % PAGE];
		if (page === undefined) void this.#load(index);
		return undefined;
	}
	async #load(index: number): Promise<void> {
		this.#pages.set(index, null);
		try {
			const page = await readPart(this.path, index * PAGE, PAGE);
			if (this.#pages.get(index) !== null) return;
			this.#pages.set(index, page);
			this.error = undefined;
			for (const old of this.#pages.keys()) {
				if (this.#pages.size <= KEPT) break;
				if (old !== index) this.#pages.delete(old);
			}
		} catch (error) {
			// Not asked for again until something changes.
			this.error = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error);
		}
		this.version++;
	}
	/** Bytes with the changes in them. */
	async read(at: number, length: number): Promise<Uint8Array> {
		const out = await readPart(this.path, at, length);
		if (this.edits.size < out.length) {
			for (const [place, value] of this.edits) if (place >= at && place < at + out.length) out[place - at] = value;
		} else for (let i = 0; i < out.length; i++) out[i] = this.edits.get(at + i) ?? out[i]!;
		return out;
	}

	#put(at: number, values: (number | undefined)[]): void {
		values.forEach((v, i) => (v === undefined ? this.edits.delete(at + i) : this.edits.set(at + i, v)));
		this.version++;
	}
	write(at: number, bytes: ArrayLike<number>, join = false): void {
		const after = Array.from(bytes).slice(0, Math.max(0, this.size - at));
		if (!after.length || this.readOnly) return;
		const last = this.#undo.at(-1);
		// The two digits of one byte are one step.
		if (join && last && last.at === at && last.after.length === after.length && !this.#redo.length) last.after = after;
		else this.#undo.push({ at, before: after.map((_, i) => this.edits.get(at + i)), after });
		this.#redo = [];
		this.#put(at, after);
	}
	/** Returns the place that changed. */
	undo(): number | undefined {
		const step = this.#undo.pop();
		if (!step) return undefined;
		this.#redo.push(step);
		this.#put(step.at, step.before);
		return step.at;
	}
	redo(): number | undefined {
		const step = this.#redo.pop();
		if (!step) return undefined;
		this.#undo.push(step);
		this.#put(step.at, step.after);
		return step.at;
	}

	async save(): Promise<void> {
		const edits = [...this.edits].sort((a, b) => a[0] - b[0]);
		const patches: { position: number; bytes: number[] }[] = [];
		for (const [at, value] of edits) {
			const last = patches.at(-1);
			if (last && last.position + last.bytes.length === at) last.bytes.push(value);
			else patches.push({ position: at, bytes: [value] });
		}
		await patchFile(this.path, patches.map((p) => ({ position: p.position, bytes: Uint8Array.from(p.bytes) })));
		for (const [at, value] of edits) if (this.edits.get(at) === value) this.edits.delete(at);
		// Undoing goes back to what the file held before: those bytes are changes now.
		this.#undo = [];
		this.#redo = [];
		this.#pages.clear();
		this.version++;
	}
	/** After something else changed the file. */
	async refresh(): Promise<void> {
		const entry = await statPath(this.path).catch(() => null);
		if (!entry) return;
		this.size = entry.size;
		for (const at of this.edits.keys()) if (at >= entry.size) this.edits.delete(at);
		this.#pages.clear();
		this.version++;
	}

	/** Finds bytes from a place on, and then from the start. */
	async find(pattern: Uint8Array, from: number, back = false, signal?: AbortSignal, progress?: (part: number) => void): Promise<number | undefined> {
		const CHUNK = 1024 * 1024;
		const { size } = this;
		if (!pattern.length || pattern.length > size) return undefined;
		const scan = async (start: number, end: number): Promise<number | undefined> => {
			// `start` up to `end` are the places where a match can begin.
			const steps = Math.ceil((end - start) / CHUNK);
			for (let n = 0; n < steps; n++) {
				if (signal?.aborted) return undefined;
				const i = back ? steps - 1 - n : n;
				const at = start + i * CHUNK;
				const count = Math.min(CHUNK, end - at);
				const found = indexOfBytes(await this.read(at, count + pattern.length - 1), pattern, back);
				if (found >= 0 && found < count) return at + found;
				progress?.((n + 1) / steps);
			}
			return undefined;
		};
		const last = size - pattern.length + 1;
		const middle = Math.max(0, Math.min(last, from));
		return back ? ((await scan(0, middle)) ?? (await scan(middle, last))) : ((await scan(middle, last)) ?? (await scan(0, middle)));
	}
}

export function indexOfBytes(bytes: Uint8Array, pattern: Uint8Array, last = false): number {
	const end = bytes.length - pattern.length;
	const matches = (at: number) => {
		for (let i = 1; i < pattern.length; i++) if (bytes[at + i] !== pattern[i]) return false;
		return true;
	};
	if (last) {
		for (let at = bytes.lastIndexOf(pattern[0]!, end); at >= 0; at = at ? bytes.lastIndexOf(pattern[0]!, at - 1) : -1) if (matches(at)) return at;
		return -1;
	}
	for (let at = bytes.indexOf(pattern[0]!); at >= 0 && at <= end; at = bytes.indexOf(pattern[0]!, at + 1)) if (matches(at)) return at;
	return -1;
}

/** What is searched for: `4D 5A` or `0x4D5A` are bytes, `"text"` and everything else is text. */
export function readPattern(text: string, kind: 'auto' | 'hex' | 'text' = 'auto'): Uint8Array | undefined {
	const hex = text.replace(/0x|[\s,]/gi, '');
	const isHex = hex.length > 0 && hex.length % 2 === 0 && /^[\da-f]+$/i.test(hex);
	if (kind === 'hex' || (kind === 'auto' && isHex && (/^0x/i.test(text.trim()) || /^([\da-f]{2}[\s,]+)+[\da-f]{2}$/i.test(text.trim())))) return isHex ? Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)) : undefined;
	return text ? new TextEncoder().encode(text) : undefined;
}

/** `1f0`, `0x1F0` and `1F0h` are hexadecimal, `#496` decimal, `+10` and `-10` go on from here. */
export function readOffset(text: string, here: number): number | undefined {
	const t = text.trim();
	const sign = /^[+-]/.exec(t)?.[0];
	const rest = sign ? t.slice(1).trim() : t;
	const decimal = /^#(\d+)$/.exec(rest)?.[1];
	const hex = /^(?:0x)?([\da-f]+)h?$/i.exec(rest)?.[1];
	const value = decimal !== undefined ? parseInt(decimal, 10) : hex !== undefined ? parseInt(hex, 16) : NaN;
	if (!Number.isSafeInteger(value)) return undefined;
	return sign ? here + (sign === '-' ? -value : value) : value;
}

export interface Reading {
	id: string;
	label: string;
	size: number;
	read(view: DataView, little: boolean): string;
	write?(view: DataView, text: string, little: boolean): void;
}
const integer = (bits: 8 | 16 | 32, signed: boolean): Reading => {
	const type = `${signed ? 'Int' : 'Uint'}${bits}` as 'Int8';
	return {
		id: type,
		label: `${signed ? 'Signed' : 'Unsigned'} ${bits} bit`,
		size: bits / 8,
		read: (v, little) => String((v[`get${type}`] as (at: number, little?: boolean) => number).call(v, 0, little)),
		write: (v, text, little) => {
			const n = Number(text);
			const [min, max] = signed ? [-(2 ** (bits - 1)), 2 ** (bits - 1) - 1] : [0, 2 ** bits - 1];
			if (!text.trim() || !Number.isInteger(n) || n < min || n > max) throw new Error(`A whole number from ${min} to ${max} fits here`);
			(v[`set${type}`] as (at: number, value: number, little?: boolean) => void).call(v, 0, n, little);
		}
	};
};
const big = (signed: boolean): Reading => ({
	id: signed ? 'Int64' : 'Uint64',
	label: `${signed ? 'Signed' : 'Unsigned'} 64 bit`,
	size: 8,
	read: (v, little) => String(signed ? v.getBigInt64(0, little) : v.getBigUint64(0, little)),
	write: (v, text, little) => {
		const n = BigInt(text.trim() || 'x');
		if (n !== (signed ? BigInt.asIntN(64, n) : BigInt.asUintN(64, n))) throw new Error('This number does not fit');
		if (signed) v.setBigInt64(0, n, little);
		else v.setBigUint64(0, n, little);
	}
});
const float = (bits: 32 | 64): Reading => ({
	id: `Float${bits}`,
	label: `Decimal ${bits} bit`,
	size: bits / 8,
	read: (v, little) => (bits === 32 ? String(Number(v.getFloat32(0, little).toPrecision(7))) : String(v.getFloat64(0, little))),
	write: (v, text, little) => {
		const n = Number(text);
		if (!text.trim() || (Number.isNaN(n) && text.trim() !== 'NaN')) throw new Error('This is not a number');
		if (bits === 32) v.setFloat32(0, n, little);
		else v.setFloat64(0, n, little);
	}
});
const date = (seconds: number): string => {
	const d = new Date(seconds * 1000);
	return Number.isNaN(d.getTime()) || Math.abs(seconds) > 1e11 ? '' : d.toISOString().replace('.000Z', ' UTC').replace('T', ' ');
};
/** The bytes at the cursor as numbers and more. */
export const READINGS: Reading[] = [
	integer(8, true),
	integer(8, false),
	integer(16, true),
	integer(16, false),
	integer(32, true),
	integer(32, false),
	big(true),
	big(false),
	float(32),
	float(64),
	{ id: 'bits', label: 'Bits', size: 1, read: (v) => v.getUint8(0).toString(2).padStart(8, '0'), write: (v, text) => {
		if (!/^[01]{1,8}$/.test(text.trim())) throw new Error('Up to eight ones and zeros fit here');
		v.setUint8(0, parseInt(text.trim(), 2));
	} },
	{ id: 'utf8', label: 'UTF-8 character', size: 1, read: (v) => {
		const first = v.getUint8(0);
		const length = first < 0x80 ? 1 : first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 0;
		if (!length || length > v.byteLength || first < 0x20) return '';
		try {
			const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(v.buffer, v.byteOffset, length));
			return `${text}  U+${text.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
		} catch {
			return '';
		}
	} },
	{ id: 'time32', label: 'Date (32 bit)', size: 4, read: (v, little) => date(v.getUint32(0, little)) },
	{ id: 'time64', label: 'Date (64 bit)', size: 8, read: (v, little) => date(Number(v.getBigInt64(0, little))) }
];

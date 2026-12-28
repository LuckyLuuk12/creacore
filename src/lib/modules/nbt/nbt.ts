import { t } from '#lib/i18n/index.ts';
import { adopt, type DataNode, type Kind } from '#lib/modules/data-tree/node.ts';

/** Minecraft's own data format (NBT), as Java and Bedrock write it. */

export const TYPES = ['end', 'byte', 'short', 'int', 'long', 'float', 'double', 'byteArray', 'string', 'list', 'compound', 'intArray', 'longArray'] as const;
export type Type = (typeof TYPES)[number];
export type Numbers = Int8Array | Int32Array | BigInt64Array;

export interface NbtNode extends DataNode {
	type: Type;
	children?: NbtNode[];
	/** The numbers of an array. */
	data?: Numbers;
	/** Of an empty list: the kind it said to hold. */
	holds?: number;
}
export interface NbtFile {
	root: NbtNode;
	/** The name of the outermost value; nearly always empty. */
	name: string;
	packing: 'gzip' | 'deflate' | 'none';
	little: boolean;
	/** Bedrock's level.dat starts with its version and length. */
	header?: number;
}

const KINDS: Record<Type, Kind> = { end: 'null', byte: 'number', short: 'number', int: 'number', long: 'number', float: 'number', double: 'number', byteArray: 'string', string: 'string', list: 'array', compound: 'object', intArray: 'string', longArray: 'string' };
/** Longer arrays are not shown as text, and so not changed by hand. */
const SHOWN = 4096;
const MOST = 1024 * 1024 * 1024;
const DEPTH = 512;
const TOO_LARGE = 'The data is too large';

export function make(type: Type, value?: string | Numbers): NbtNode {
	const node: NbtNode = { kind: KINDS[type], type, from: 0, to: 0, keyFrom: 0 };
	if (type === 'list' || type === 'compound') node.children = [];
	else if (typeof value === 'object') setNumbers(node, value);
	else node.value = value ?? '';
	return node;
}
export function setNumbers(node: NbtNode, data: Numbers): void {
	node.data = data;
	node.locked = data.length > SHOWN;
	node.value = node.locked ? t(`${data.length} numbers`) : data.join(', ');
}

/** Java's own kind of UTF-8: no zero bytes, and pairs written as two times three. */
function readText(bytes: Uint8Array): string {
	let plain = true;
	for (const b of bytes)
		if (b >= 0x80 || !b) {
			plain = false;
			break;
		}
	if (plain) return new TextDecoder().decode(bytes);
	let out = '';
	for (let i = 0; i < bytes.length; ) {
		const a = bytes[i++]!;
		if (a < 0x80) out += String.fromCharCode(a);
		else if (a >> 5 === 6) out += String.fromCharCode(((a & 31) << 6) | (bytes[i++]! & 63));
		else if (a >> 4 === 14) out += String.fromCharCode(((a & 15) << 12) | ((bytes[i++]! & 63) << 6) | (bytes[i++]! & 63));
		else if (a >> 3 === 30) out += String.fromCodePoint(Math.min(0x10ffff, ((a & 7) << 18) | ((bytes[i++]! & 63) << 12) | ((bytes[i++]! & 63) << 6) | (bytes[i++]! & 63)));
		else out += '\ufffd';
	}
	return out;
}
function writeText(text: string, java: boolean): Uint8Array {
	if (!java || /^[\x01-\x7f]*$/.test(text)) return new TextEncoder().encode(text);
	const out: number[] = [];
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		if (c && c < 0x80) out.push(c);
		else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
		else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
	}
	return Uint8Array.from(out);
}

const float = (n: number): string => {
	if (!Number.isFinite(n) || Object.is(n, -0)) return Object.is(n, -0) ? '-0' : String(n);
	// The shortest text that gives the same 32 bits.
	for (let digits = 1; digits < 10; digits++) {
		const text = String(Number(n.toPrecision(digits)));
		if (Math.fround(Number(text)) === n) return text;
	}
	return String(n);
};

class Reader {
	at = 0;
	#view: DataView;
	constructor(
		private readonly bytes: Uint8Array,
		private readonly little: boolean
	) {
		this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}
	#take(size: number): number {
		const at = this.at;
		if (size < 0 || at + size > this.bytes.length) throw new Error('The data ends too early');
		this.at += size;
		return at;
	}
	byte = () => this.#view.getUint8(this.#take(1));
	int = () => this.#view.getInt32(this.#take(4), this.little);
	text(): string {
		const size = this.#view.getUint16(this.#take(2), this.little);
		const at = this.#take(size);
		return readText(this.bytes.subarray(at, at + size));
	}
	value(id: number, depth = 0): NbtNode {
		const type = TYPES[id];
		if (!type || !id) throw new Error(`There is no kind of value with number ${id}`);
		if (depth > DEPTH) throw new Error('The data is nested too deep');
		switch (type) {
			case 'byte':
				return make(type, String(this.#view.getInt8(this.#take(1))));
			case 'short':
				return make(type, String(this.#view.getInt16(this.#take(2), this.little)));
			case 'int':
				return make(type, String(this.int()));
			case 'long':
				return make(type, String(this.#view.getBigInt64(this.#take(8), this.little)));
			case 'float':
				return make(type, float(this.#view.getFloat32(this.#take(4), this.little)));
			case 'double': {
				const n = this.#view.getFloat64(this.#take(8), this.little);
				return make(type, Object.is(n, -0) ? '-0' : String(n));
			}
			case 'string':
				return make(type, this.text());
			case 'byteArray': {
				const size = this.int();
				const at = this.#take(size);
				return make(type, new Int8Array(this.bytes.slice(at, at + size).buffer));
			}
			case 'intArray': {
				const size = this.int();
				const at = this.#take(size * 4);
				return make(type, Int32Array.from({ length: size }, (_, i) => this.#view.getInt32(at + i * 4, this.little)));
			}
			case 'longArray': {
				const size = this.int();
				const at = this.#take(size * 8);
				const out = new BigInt64Array(size);
				for (let i = 0; i < size; i++) out[i] = this.#view.getBigInt64(at + i * 8, this.little);
				return make(type, out);
			}
			case 'list': {
				const node = make(type);
				const of = this.byte();
				const size = this.int();
				if (size > 0 && !of) throw new Error('A list says nothing of what it holds');
				if (size > this.bytes.length - this.at) throw new Error('The data ends too early');
				node.holds = of;
				for (let i = 0; i < size; i++) {
					const child = this.value(of, depth + 1);
					child.key = i;
					adopt(node, child);
				}
				return node;
			}
			default: {
				const node = make('compound');
				for (let of = this.byte(); of; of = this.byte()) {
					const key = this.text();
					const child = this.value(of, depth + 1);
					child.key = key;
					adopt(node, child);
				}
				return node;
			}
		}
	}
}

async function pump(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
	const reader = new Blob([bytes.slice()]).stream().pipeThrough(stream).getReader();
	const parts: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > MOST) {
			await reader.cancel().catch(() => undefined);
			throw new Error(TOO_LARGE);
		}
		parts.push(value as Uint8Array<ArrayBuffer>);
	}
	return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** Whether the first bytes of a file can be NBT. */
export function looksLikeNbt(head: Uint8Array): boolean {
	if (head[0] === 0x1f && head[1] === 0x8b) return true;
	if (head[0] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(head[1]!)) return true;
	// An outermost object, and then a short name (either order), or Bedrock's header before it.
	if (head[0] === 10 && (head[1] === 0 || head[2] === 0)) return true;
	return head[8] === 10 && head[2] === 0 && head[3] === 0;
}

export async function readNbt(bytes: Uint8Array): Promise<NbtFile> {
	let packing: NbtFile['packing'] = 'none';
	let data = bytes;
	if (bytes[0] === 0x1f && bytes[1] === 0x8b) packing = 'gzip';
	else if (bytes[0] === 0x78 && bytes[0] * 256 + bytes[1]! > 0 && (bytes[0] * 256 + bytes[1]!) % 31 === 0) packing = 'deflate';
	if (packing !== 'none') {
		data = await pump(bytes, new DecompressionStream(packing)).catch((error: Error) => {
			throw new Error(error.message === TOO_LARGE ? TOO_LARGE : 'The packed data is damaged');
		});
	}
	const attempt = (little: boolean, header?: number): NbtFile => {
		const reader = new Reader(data, little);
		if (header !== undefined) reader.at = 8;
		const id = reader.byte();
		if (id !== 10 && id !== 9) throw new Error('This is no NBT data');
		const name = reader.text();
		const root = reader.value(id);
		// Some programs fill the file up with zeros.
		if (data.subarray(reader.at).some((b) => b)) throw new Error('There is more in the file than its data');
		return { root, name, packing, little, ...(header !== undefined && { header }) };
	};
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const tries: (() => NbtFile)[] = [() => attempt(false), () => attempt(true)];
	if (data.length > 8 && view.getInt32(4, true) === data.length - 8) tries.unshift(() => attempt(true, view.getInt32(0, true)));
	let first: unknown;
	for (const run of tries) {
		try {
			return run();
		} catch (error) {
			first ??= error;
		}
	}
	throw first;
}

class Writer {
	#bytes = new Uint8Array(1 << 16);
	#view = new DataView(this.#bytes.buffer);
	size = 0;
	constructor(private readonly little: boolean) {}
	#room(more: number): number {
		if (this.size + more > this.#bytes.length) {
			const next = new Uint8Array(Math.max(this.#bytes.length * 2, this.size + more));
			next.set(this.#bytes);
			this.#bytes = next;
			this.#view = new DataView(next.buffer);
		}
		const at = this.size;
		this.size += more;
		return at;
	}
	done = () => this.#bytes.slice(0, this.size);
	raw(bytes: Uint8Array): void {
		const at = this.#room(bytes.length);
		this.#bytes.set(bytes, at);
	}
	byte(n: number): void {
		const at = this.#room(1);
		this.#view.setUint8(at, n);
	}
	int(n: number): void {
		const at = this.#room(4);
		this.#view.setInt32(at, n, this.little);
	}
	text(text: string): void {
		const bytes = writeText(text, !this.little);
		if (bytes.length > 65_535) throw new Error(`The text "${text.slice(0, 40)}…" is too long for this kind of file`);
		const at = this.#room(2);
		this.#view.setUint16(at, bytes.length, this.little);
		this.raw(bytes);
	}
	value(node: NbtNode): void {
		const text = String(node.value ?? '');
		switch (node.type) {
			case 'byte':
				return this.byte(Number(text));
			case 'short': {
				const at = this.#room(2);
				return this.#view.setInt16(at, Number(text), this.little);
			}
			case 'int':
				return this.int(Number(text));
			case 'long': {
				const at = this.#room(8);
				return this.#view.setBigInt64(at, BigInt(text), this.little);
			}
			case 'float': {
				const at = this.#room(4);
				return this.#view.setFloat32(at, Number(text), this.little);
			}
			case 'double': {
				const at = this.#room(8);
				return this.#view.setFloat64(at, Number(text), this.little);
			}
			case 'string':
				return this.text(text);
			case 'byteArray': {
				const data = node.data as Int8Array;
				this.int(data.length);
				return this.raw(new Uint8Array(data.buffer, data.byteOffset, data.length));
			}
			case 'intArray':
				this.int(node.data!.length);
				for (const n of node.data as Int32Array) this.int(n);
				return;
			case 'longArray': {
				const data = node.data as BigInt64Array;
				this.int(data.length);
				const at = this.#room(data.length * 8);
				data.forEach((n, i) => this.#view.setBigInt64(at + i * 8, n, this.little));
				return;
			}
			case 'list': {
				const children = node.children!;
				this.byte(children.length ? TYPES.indexOf(children[0]!.type) : (node.holds ?? 0));
				this.int(children.length);
				for (const c of children) this.value(c);
				return;
			}
			case 'compound':
				for (const c of node.children!) {
					this.byte(TYPES.indexOf(c.type));
					this.text(String(c.key));
					this.value(c);
				}
				this.byte(0);
		}
	}
}

export async function writeNbt(file: NbtFile): Promise<Uint8Array> {
	const writer = new Writer(file.little);
	writer.byte(TYPES.indexOf(file.root.type));
	writer.text(file.name);
	writer.value(file.root);
	let bytes = writer.done();
	if (file.header !== undefined) {
		const head = new DataView(new ArrayBuffer(8));
		head.setInt32(0, file.header, true);
		head.setInt32(4, bytes.length, true);
		const whole = new Uint8Array(8 + bytes.length);
		whole.set(new Uint8Array(head.buffer));
		whole.set(bytes, 8);
		bytes = whole;
	}
	return file.packing === 'none' ? bytes : pump(bytes, new CompressionStream(file.packing));
}

const LIMITS: Partial<Record<Type, [bigint, bigint]>> = { byte: [-128n, 127n], short: [-32768n, 32767n], int: [-(2n ** 31n), 2n ** 31n - 1n], long: [-(2n ** 63n), 2n ** 63n - 1n], byteArray: [-128n, 127n], intArray: [-(2n ** 31n), 2n ** 31n - 1n], longArray: [-(2n ** 63n), 2n ** 63n - 1n] };
const NAMES: Record<Type, string> = { end: 'nothing', byte: 'byte', short: 'short', int: 'int', long: 'long', float: 'float', double: 'double', byteArray: 'bytes', string: 'text', list: 'list', compound: 'object', intArray: 'ints', longArray: 'longs' };
export const nameOf = (type: Type): string => NAMES[type];

/** Reads typed text as a value of a type; throws in words for the person when it does not fit. */
export function readAs(type: Type, text: string): string | Numbers {
	const whole = (part: string): bigint => {
		const t = part.trim().replace(/[bsl]$/i, '');
		const n = /^(true|false)$/i.test(t) && type === 'byte' ? BigInt(/^true$/i.test(t)) : /^[+-]?\d+$/.test(t) ? BigInt(t.replace(/^\+/, '')) : undefined;
		const [low, high] = LIMITS[type]!;
		if (n === undefined) throw new Error(`"${part.trim()}" is not a whole number`);
		if (n < low || n > high) throw new Error(`${n} does not fit: ${NAMES[type]} go from ${low} to ${high}`);
		return n;
	};
	if (type === 'string') return text;
	if (type === 'float' || type === 'double') {
		const t = text.trim().replace(/[fd]$/i, '');
		if (/^-?(NaN|Infinity)$/.test(text.trim())) return text.trim();
		if (!t || Number.isNaN(Number(t)) || !/^[+-]?[\d.]+(e[+-]?\d+)?$/i.test(t)) throw new Error(`"${text.trim()}" is not a number`);
		return type === 'float' ? float(Math.fround(Number(t))) : Object.is(Number(t), -0) ? '-0' : String(Number(t));
	}
	if (type === 'byteArray' || type === 'intArray' || type === 'longArray') {
		const parts = text.replace(/^\s*\[(?:[BIL];)?|\]\s*$/g, '').split(/[\s,]+/).filter(Boolean).map(whole);
		return type === 'longArray' ? BigInt64Array.from(parts) : type === 'intArray' ? Int32Array.from(parts, Number) : Int8Array.from(parts, Number);
	}
	return String(whole(text));
}

export function clone(node: NbtNode): NbtNode {
	const copy: NbtNode = { ...node, ...(node.data && { data: node.data.slice() as Numbers }) };
	delete copy.parent;
	if (node.children) {
		copy.children = [];
		for (const c of node.children) adopt(copy, clone(c));
	}
	return copy;
}
export const child = (node: NbtNode | undefined, key: string | number): NbtNode | undefined => node?.children?.find((c) => c.key === key);
/** Follows names in objects. */
export const under = (node: NbtNode | undefined, ...keys: (string | number)[]): NbtNode | undefined => keys.reduce<NbtNode | undefined>(child, node);

/** The way it is written in commands: `{Count:1b,id:"stone"}`. */
export function toSnbt(node: NbtNode, indent?: string, now = ''): string {
	const quote = (t: string) => `"${t.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\n')}"`;
	const suffix: Partial<Record<Type, string>> = { byte: 'b', short: 's', long: 'L', float: 'f', double: 'd' };
	if (node.data) return `[${node.type === 'byteArray' ? 'B' : node.type === 'intArray' ? 'I' : 'L'};${[...node.data].map((n) => `${n}${node.type === 'byteArray' ? 'b' : node.type === 'longArray' ? 'L' : ''}`).join(',')}]`;
	if (node.type === 'string') return quote(String(node.value));
	if (!node.children) return `${node.value}${suffix[node.type] ?? ''}`;
	const [open, close] = node.type === 'list' ? '[]' : '{}';
	if (!node.children.length) return `${open}${close}`;
	const deeper = now + (indent ?? '');
	const parts = node.children.map((c) => (node.type === 'list' ? '' : `${/^[\w.+-]+$/.test(String(c.key)) ? c.key : quote(String(c.key))}:${indent === undefined ? '' : ' '}`) + toSnbt(c, indent, deeper));
	return indent === undefined ? `${open}${parts.join(',')}${close}` : `${open}\n${deeper}${parts.join(`,\n${deeper}`)}\n${now}${close}`;
}

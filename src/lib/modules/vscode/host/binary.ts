/**
 * Binary data in messages between a page and its extension. The way between
 * them carries JSON: arrays of bytes travel as text and are arrays again on
 * the other side, as in VS Code.
 */
const KEY = '$ccBytes';

const TYPES = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array, DataView };

function toBase64(bytes: Uint8Array): string {
	let text = '';
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

/** The same value with its binary parts as text. */
export function packBytes(value: unknown, depth = 0): unknown {
	if (!value || typeof value !== 'object' || depth > 24) return value;
	if (value instanceof ArrayBuffer) return { [KEY]: toBase64(new Uint8Array(value)) };
	if (ArrayBuffer.isView(value)) {
		// A Buffer of Node.js is a Uint8Array too.
		const type = value instanceof Uint8Array ? 'Uint8Array' : value.constructor.name;
		return { [KEY]: toBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)), type };
	}
	if (Array.isArray(value)) return value.map((v) => packBytes(v, depth + 1));
	const prototype = Object.getPrototypeOf(value) as unknown;
	if (prototype !== Object.prototype && prototype !== null) return value;
	return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, packBytes(v, depth + 1)]));
}

export function unpackBytes(value: unknown, depth = 0): unknown {
	if (!value || typeof value !== 'object' || depth > 24) return value;
	if (Array.isArray(value)) return value.map((v) => unpackBytes(v, depth + 1));
	const packed = value as { [KEY]?: unknown; type?: string };
	if (typeof packed[KEY] === 'string') {
		const { buffer } = Uint8Array.from(atob(packed[KEY]), (c) => c.charCodeAt(0));
		const Type = packed.type && Object.hasOwn(TYPES, packed.type) ? (TYPES[packed.type as keyof typeof TYPES] as new (buffer: ArrayBuffer) => unknown) : undefined;
		return Type ? new Type(buffer) : buffer;
	}
	return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unpackBytes(v, depth + 1)]));
}

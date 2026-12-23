/**
 * Minimal zip reader for the browser preview, which has no native side to
 * unpack .vsix packages: reads the central directory and inflates entries
 * with the platform's DecompressionStream.
 */

export async function unzip(bytes: Uint8Array, most = 512 * 1024 * 1024): Promise<Map<string, Uint8Array>> {
	const files = new Map<string, Uint8Array>();
	let total = 0;
	for (const [name, read] of zipEntries(bytes)) {
		const data = await read(most - total);
		files.set(name, data);
		total += data.length;
		if (total > most) throw new Error(TOO_LARGE);
	}
	return files;
}

/** What a zip file holds; each file is only unpacked when it is read. */
export function zipEntries(bytes: Uint8Array): Map<string, (most?: number) => Promise<Uint8Array>> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let end = -1;
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
		if (view.getUint32(i, true) === 0x06054b50) {
			end = i;
			break;
		}
	}
	if (end < 0) throw new Error('not a zip file');
	const count = view.getUint16(end + 10, true);
	let at = view.getUint32(end + 16, true);
	const files = new Map<string, (most?: number) => Promise<Uint8Array>>();
	const decoder = new TextDecoder();
	for (let n = 0; n < count; n++) {
		if (view.getUint32(at, true) !== 0x02014b50) throw new Error('broken zip directory');
		const method = view.getUint16(at + 10, true);
		const size = view.getUint32(at + 20, true);
		const nameLength = view.getUint16(at + 28, true);
		const extraLength = view.getUint16(at + 30, true);
		const commentLength = view.getUint16(at + 32, true);
		const local = view.getUint32(at + 42, true);
		const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
		at += 46 + nameLength + extraLength + commentLength;
		if (name.endsWith('/') || (method !== 0 && method !== 8)) continue;
		files.set(name, async (most = 512 * 1024 * 1024) => {
			const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
			const data = bytes.subarray(start, start + size);
			return method ? inflate(data, most) : data;
		});
	}
	return files;
}

const TOO_LARGE = 'the zip file holds more than can be unpacked';

/** Stops at `most` bytes: a small zip file can hold an endless amount of zeros. */
async function inflate(data: Uint8Array, most: number): Promise<Uint8Array> {
	const reader = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
	const parts: Uint8Array[] = [];
	let length = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		length += value.length;
		if (length > most) {
			await reader.cancel().catch(() => undefined);
			throw new Error(TOO_LARGE);
		}
		parts.push(value);
	}
	const out = new Uint8Array(length);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

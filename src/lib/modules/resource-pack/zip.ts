/** Writes zip files, with the platform's own compression. */

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** Already compressed; trying again only costs time. */
const PACKED = /\.(png|jpe?g|ogg|mp3|zip|webp)$/i;

export async function zip(files: { name: string; bytes: () => Promise<Uint8Array> }[], onProgress?: (done: number) => void): Promise<Blob> {
	const parts: Uint8Array<ArrayBuffer>[] = [];
	const directory: Uint8Array<ArrayBuffer>[] = [];
	let at = 0;
	const put = (bytes: Uint8Array<ArrayBuffer>) => {
		parts.push(bytes);
		at += bytes.length;
	};
	if (files.length > 65_535) throw new Error('Too many files for a zip.');
	for (const [i, file] of files.entries()) {
		const data = (await file.bytes()) as Uint8Array<ArrayBuffer>;
		let body = data;
		if (data.length > 64 && !PACKED.test(file.name)) {
			const small = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
			if (small.length < data.length) body = small;
		}
		const name = new TextEncoder().encode(file.name);
		// Shared by the local header and the directory: version, UTF-8 names, method, a fixed date (1980), sizes.
		const common = new DataView(new ArrayBuffer(26));
		common.setUint16(0, 20, true);
		common.setUint16(2, 0x0800, true);
		common.setUint16(4, body === data ? 0 : 8, true);
		common.setUint16(8, 0x21, true);
		common.setUint32(10, crc32(data), true);
		common.setUint32(14, body.length, true);
		common.setUint32(18, data.length, true);
		common.setUint16(22, name.length, true);
		const local = new Uint8Array(30 + name.length);
		new DataView(local.buffer).setUint32(0, 0x04034b50, true);
		local.set(new Uint8Array(common.buffer), 4);
		local.set(name, 30);
		const entry = new Uint8Array(46 + name.length);
		const view = new DataView(entry.buffer);
		view.setUint32(0, 0x02014b50, true);
		view.setUint16(4, 20, true);
		entry.set(new Uint8Array(common.buffer), 6);
		view.setUint32(42, at, true);
		entry.set(name, 46);
		directory.push(entry);
		put(local);
		put(body);
		onProgress?.((i + 1) / files.length);
	}
	const start = at;
	directory.forEach(put);
	if (at > 0xffffffff) throw new Error('Too large for a zip.');
	const end = new DataView(new ArrayBuffer(22));
	end.setUint32(0, 0x06054b50, true);
	end.setUint16(8, files.length, true);
	end.setUint16(10, files.length, true);
	end.setUint32(12, at - start, true);
	end.setUint32(16, start, true);
	put(new Uint8Array(end.buffer));
	return new Blob(parts, { type: 'application/zip' });
}

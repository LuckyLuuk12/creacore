/** Camera RAW files hold the photo as the camera would have saved it, as a JPEG. That is what is shown. */

export const RAW_EXTENSIONS = ['dng', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'raf', 'orf', 'rw2', 'pef', 'srw', 'raw', '3fr', 'erf', 'kdc', 'dcr', 'mrw', 'iiq', 'x3f'];

interface Found {
	from: number;
	to: number;
	width: number;
	height: number;
	/** Has its own Exif, which says how it is turned. */
	exif: boolean;
}

/** Reads the parts of a JPEG that starts at a place; nothing when it is none that browsers show. */
function jpegAt(bytes: Uint8Array, from: number): Found | undefined {
	let at = from + 2;
	let size: { width: number; height: number } | undefined;
	let exif = false;
	while (at + 4 <= bytes.length) {
		if (bytes[at] !== 0xff) return undefined;
		const marker = bytes[at + 1]!;
		if (marker === 0xff) {
			at++;
			continue;
		}
		const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
		if (length < 2) return undefined;
		// Lossless ones (C3) hold the sensor's own data.
		if (marker >= 0xc0 && marker <= 0xc2) {
			if (bytes[at + 4] !== 8) return undefined;
			size = { height: (bytes[at + 5]! << 8) | bytes[at + 6]!, width: (bytes[at + 7]! << 8) | bytes[at + 8]! };
		} else if (marker === 0xc3 || (marker > 0xc4 && marker < 0xd0 && marker !== 0xc8 && marker !== 0xcc)) return undefined;
		if (marker === 0xe1 && bytes[at + 4] === 0x45 && bytes[at + 5] === 0x78) exif = true;
		at += 2 + length;
		if (marker !== 0xda) continue;
		if (!size?.width || !size.height) return undefined;
		// The picture itself, up to the next marker that is no part of it.
		for (;;) {
			at = bytes.indexOf(0xff, at);
			if (at < 0 || at + 1 >= bytes.length) return undefined;
			const next = bytes[at + 1]!;
			if (next === 0xd9) return { from, to: at + 2, ...size, exif };
			if (next === 0 || next === 0xff || (next >= 0xd0 && next <= 0xd7)) at += next === 0xff ? 1 : 2;
			// More scans of a progressive picture.
			else at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
		}
	}
	return undefined;
}

/** How the photo is turned (1 to 8, as Exif numbers it), as the RAW file itself says. */
export function orientation(bytes: Uint8Array): number {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const tiff = (at: number): number => {
		const little = bytes[at] === 0x49;
		if (!little && bytes[at] !== 0x4d) return 0;
		const dir = at + view.getUint32(at + 4, little);
		const count = view.getUint16(dir, little);
		for (let i = 0; i < count; i++) if (view.getUint16(dir + 2 + i * 12, little) === 0x112) return view.getUint16(dir + 2 + i * 12 + 8, little);
		return 1;
	};
	try {
		const start = tiff(0);
		if (start) return start >= 1 && start <= 8 ? start : 1;
		// CR3 keeps a small TIFF in a box.
		for (let at = bytes.indexOf(0x43); at >= 0 && at < 100_000; at = bytes.indexOf(0x43, at + 1)) {
			if (bytes[at + 1] === 0x4d && bytes[at + 2] === 0x54 && bytes[at + 3] === 0x31) {
				const found = tiff(at + 4);
				return found >= 1 && found <= 8 ? found : 1;
			}
		}
	} catch {
		// Not as expected: shown as it is.
	}
	return 1;
}

/** The largest photo in a RAW file, as a JPEG. */
export function rawPreview(bytes: Uint8Array): Uint8Array | undefined {
	let best: Found | undefined;
	for (let at = bytes.indexOf(0xff); at >= 0 && at + 3 < bytes.length; at = bytes.indexOf(0xff, at + 1)) {
		if (bytes[at + 1] !== 0xd8 || bytes[at + 2] !== 0xff) continue;
		const found = jpegAt(bytes, at);
		if (!found) continue;
		if (!best || found.width * found.height > best.width * best.height) best = found;
		at = found.to - 1;
	}
	if (!best) return undefined;
	const jpeg = bytes.slice(best.from, best.to);
	const turned = best.exif ? 1 : orientation(bytes);
	if (turned === 1) return jpeg;
	const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turned, 0, 0, 0, 0, 0, 0];
	const out = new Uint8Array(jpeg.length + exif.length);
	out.set(jpeg.subarray(0, 2));
	out.set(exif, 2);
	out.set(jpeg.subarray(2), 2 + exif.length);
	return out;
}

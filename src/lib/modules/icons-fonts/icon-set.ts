/** The files an app or website icon consists of, made from one picture. */

export type IconTarget = 'windows' | 'web' | 'android' | 'macos';

/** One picture to draw. `inner` is the part of the square the picture may fill. */
export interface IconImage {
	file: string;
	size: number;
	shape: 'square' | 'round' | 'full' | 'layer';
}

const ANDROID: [string, number][] = [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]];
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
export const FAVICON_SIZES = [16, 32, 48];
/** Block type and size: the sizes for retina screens have their own types. */
export const ICNS_BLOCKS: [string, number][] = [['icp4', 16], ['icp5', 32], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512], ['ic10', 1024]];

/** Pictures saved as they are (ico and icns files are put together from others). */
export function iconImages(target: IconTarget): IconImage[] {
	if (target === 'web')
		return [
			{ file: 'web/icon-192.png', size: 192, shape: 'square' },
			{ file: 'web/icon-512.png', size: 512, shape: 'square' },
			{ file: 'web/icon-maskable-512.png', size: 512, shape: 'full' },
			{ file: 'web/apple-touch-icon.png', size: 180, shape: 'full' }
		];
	if (target === 'android')
		return [
			...ANDROID.flatMap(([d, size]): IconImage[] => [
				{ file: `android/res/mipmap-${d}/ic_launcher.png`, size, shape: 'square' },
				{ file: `android/res/mipmap-${d}/ic_launcher_round.png`, size, shape: 'round' },
				// Adaptive icons are 108 dp, of which phones show the middle 72.
				{ file: `android/res/mipmap-${d}/ic_launcher_foreground.png`, size: (size / 48) * 108, shape: 'layer' }
			]),
			{ file: 'android/play-store-512.png', size: 512, shape: 'full' }
		];
	return [];
}

/** Text files that belong to a target. */
export function iconTexts(target: IconTarget, options: { name: string; background: string }): Record<string, string> {
	if (target === 'web') {
		const manifest = {
			name: options.name,
			icons: [
				{ src: '/icon-192.png', type: 'image/png', sizes: '192x192' },
				{ src: '/icon-512.png', type: 'image/png', sizes: '512x512' },
				{ src: '/icon-maskable-512.png', type: 'image/png', sizes: '512x512', purpose: 'maskable' }
			],
			theme_color: options.background,
			background_color: options.background,
			display: 'standalone'
		};
		return {
			'web/site.webmanifest': `${JSON.stringify(manifest, null, '\t')}\n`,
			'web/head.html': '<link rel="icon" href="/favicon.ico" sizes="48x48">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n<link rel="manifest" href="/site.webmanifest">\n'
		};
	}
	if (target === 'android') {
		const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n';
		return {
			'android/res/mipmap-anydpi-v26/ic_launcher.xml': adaptive,
			'android/res/mipmap-anydpi-v26/ic_launcher_round.xml': adaptive,
			'android/res/values/ic_launcher_background.xml': `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${options.background}</color>\n</resources>\n`
		};
	}
	return {};
}

/** A Windows icon file with PNG pictures in it. */
export function writeIco(images: readonly { size: number; png: Uint8Array }[]): Uint8Array<ArrayBuffer> {
	const head = 6 + 16 * images.length;
	const out = new Uint8Array(head + images.reduce((n, i) => n + i.png.length, 0));
	const view = new DataView(out.buffer);
	view.setUint16(2, 1, true);
	view.setUint16(4, images.length, true);
	let at = head;
	images.forEach(({ size, png }, i) => {
		const e = 6 + i * 16;
		// 0 stands for 256.
		out[e] = out[e + 1] = size >= 256 ? 0 : size;
		view.setUint16(e + 4, 1, true);
		view.setUint16(e + 6, 32, true);
		view.setUint32(e + 8, png.length, true);
		view.setUint32(e + 12, at, true);
		out.set(png, at);
		at += png.length;
	});
	return out;
}

/** A macOS icon file with PNG pictures in it. */
export function writeIcns(blocks: readonly { type: string; png: Uint8Array }[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(8 + blocks.reduce((n, b) => n + 8 + b.png.length, 0));
	const view = new DataView(out.buffer);
	const ascii = (at: number, text: string) => [...text].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
	ascii(0, 'icns');
	view.setUint32(4, out.length);
	let at = 8;
	for (const { type, png } of blocks) {
		ascii(at, type);
		view.setUint32(at + 4, 8 + png.length);
		out.set(png, at + 8);
		at += 8 + png.length;
	}
	return out;
}

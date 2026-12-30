import { mediaUrl } from '#lib/app/media-url.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { extname } from '#lib/core/paths/paths.ts';
import { isTauri, os } from '#lib/core/platform/platform.ts';

/**
 * Small previews of pictures and videos (the explorer's icons and hover
 * previews). The desktop app makes them natively and caches them on disk
 * (thumbnails.rs; on Windows from the shell's own thumbnail cache, the
 * ones File Explorer shows); what it cannot read, and the browser preview,
 * fall back to drawing the file in the webview. Several load at a time,
 * newest first, so scrolling through a large folder stays smooth.
 */

export type ThumbnailKind = 'image' | 'video';

const IMAGES = new Set(['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif', 'tif', 'tiff', 'tga', 'qoi', 'pbm', 'pgm', 'ppm', 'pnm']);
const VIDEOS = new Set(['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'wmv', 'flv', 'mpeg', 'mpg', 'm2ts', '3gp']);
/** Only the Windows shell reads these (with the codec or handler installed). */
const SHELL_ONLY = new Set(['heic', 'heif', 'psd', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'orf', 'rw2', 'jxl']);
const SHELL = isTauri() && os === 'windows';
/** Drawn by the webview directly (vector pictures scale without a thumbnail). */
const WEBVIEW_ONLY = new Set(['svg', 'avif']);
const SIZE = 256;
/** Thumbnails made at once: decoding runs on native worker threads. */
const PARALLEL = Math.min(8, Math.max(3, (globalThis.navigator?.hardwareConcurrency ?? 4) - 2));
const KEEP = 400;

export function thumbnailKind(path: string): ThumbnailKind | undefined {
	// A folder of another device would download every picture whole: icons instead.
	if (isRemotePath(path)) return undefined;
	const ext = extname(path);
	return IMAGES.has(ext) || (SHELL && SHELL_ONLY.has(ext)) ? 'image' : VIDEOS.has(ext) ? 'video' : undefined;
}

/** Width and height of a picture, read from its header (desktop app) or by loading it. */
export async function pictureSize(path: string): Promise<[number, number] | undefined> {
	if (isTauri() && !WEBVIEW_ONLY.has(extname(path)) && !isRemotePath(path)) {
		try {
			const { invoke } = await import('#lib/core/platform/backend.ts');
			return await invoke<[number, number]>('picture_size', { path });
		} catch {
			// Not a format read natively: load it below.
		}
	}
	if (SHELL_ONLY.has(extname(path))) return undefined;
	try {
		const img = new Image();
		img.src = await mediaUrl(path);
		await img.decode();
		return img.naturalWidth ? [img.naturalWidth, img.naturalHeight] : undefined;
	} catch {
		return undefined;
	}
}

const cache = new Map<string, Promise<string | undefined>>();
const queue: (() => void)[] = [];
let running = 0;

function schedule<T>(job: () => Promise<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const run = () => {
			running++;
			job()
				.then(resolve, reject)
				.finally(() => {
					running--;
					queue.pop()?.();
				});
		};
		if (running < PARALLEL) run();
		// Newest first: rows scrolled into view matter more than those already gone.
		else queue.push(run);
	});
}

/**
 * Object URL of a thumbnail of `path`, or undefined when there is none.
 * `version` (the change time) makes an edited file get a new thumbnail.
 */
export function thumbnailUrl(path: string, version?: number): Promise<string | undefined> {
	const key = `${path}|${version ?? ''}`;
	let url = cache.get(key);
	if (url) {
		// Recently used entries move to the end, so the oldest are dropped first.
		cache.delete(key);
		cache.set(key, url);
		return url;
	}
	url = schedule(() => make(path)).catch(() => undefined);
	cache.set(key, url);
	if (cache.size > KEEP) {
		const [oldKey, old] = cache.entries().next().value!;
		cache.delete(oldKey);
		void old.then((u) => u && URL.revokeObjectURL(u));
	}
	return url;
}

async function make(path: string): Promise<string | undefined> {
	const kind = thumbnailKind(path);
	if (!kind) return undefined;
	if (isTauri() && !WEBVIEW_ONLY.has(extname(path))) {
		try {
			const { invoke } = await import('#lib/core/platform/backend.ts');
			const bytes = await invoke<ArrayBuffer>('thumbnail', { path });
			// A file that is only online: reading it here would download it.
			if (!bytes.byteLength) return undefined;
			return URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
		} catch {
			// Not readable natively (or no FFmpeg): let the webview try.
		}
	}
	if (SHELL_ONLY.has(extname(path))) return undefined;
	const source = await mediaUrl(path);
	const canvas = kind === 'image' ? await drawPicture(source) : await drawVideoFrame(source);
	if (!canvas) return undefined;
	const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
	return blob ? URL.createObjectURL(blob) : undefined;
}

function fit(width: number, height: number): [number, number] {
	const scale = Math.min(1, SIZE / Math.max(width, height, 1));
	return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

function canvasOf(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
	const [w, h] = fit(width, height);
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	canvas.getContext('2d')!.drawImage(source, 0, 0, w, h);
	return canvas;
}

async function drawPicture(src: string): Promise<HTMLCanvasElement | undefined> {
	const img = new Image();
	img.decoding = 'async';
	img.src = src;
	await img.decode();
	// Vector pictures without a size get a square.
	return canvasOf(img, img.naturalWidth || SIZE, img.naturalHeight || SIZE);
}

function drawVideoFrame(src: string): Promise<HTMLCanvasElement | undefined> {
	return new Promise((resolve) => {
		const video = document.createElement('video');
		video.muted = true;
		video.preload = 'auto';
		const done = (canvas?: HTMLCanvasElement) => {
			clearTimeout(timer);
			video.removeAttribute('src');
			video.load();
			resolve(canvas);
		};
		const timer = setTimeout(() => done(), 8000);
		video.onerror = () => done();
		video.onloadedmetadata = () => {
			const duration = Number.isFinite(video.duration) ? video.duration : 0;
			video.currentTime = duration ? Math.min(1, duration / 3) : 0.1;
		};
		video.onseeked = () => {
			if (!video.videoWidth) return done();
			done(canvasOf(video, video.videoWidth, video.videoHeight));
		};
		video.src = src;
	});
}

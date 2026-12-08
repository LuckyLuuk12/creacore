import { nativeErrorMessage, readImage } from '#lib/app/native-project.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { diffPixels, type DiffResult } from '../image/raster';

/** One side of a comparison: a file, or other bytes (such as a git revision). */
export interface CompareSource {
	label: string;
	/** Shown as the tooltip, usually the path. */
	detail?: string;
	path?: string;
	load: () => Promise<ArrayBuffer>;
}

export function fileSource(path: string): CompareSource {
	return { label: basename(path), detail: path, path, load: () => readImage(path) };
}

/** Size given to SVGs that do not state one. */
const SVG_FALLBACK_SIZE = 512;

async function decode(bytes: ArrayBuffer, path?: string): Promise<ImageData> {
	const svg = path?.toLowerCase().endsWith('.svg');
	let source: CanvasImageSource;
	let width: number;
	let height: number;
	let release = () => {};
	if (svg) {
		// Bitmaps cannot be made from SVG blobs; an <img> rasterises it.
		const url = URL.createObjectURL(new Blob([bytes], { type: 'image/svg+xml' }));
		const img = new Image();
		img.src = url;
		try {
			await img.decode();
		} finally {
			URL.revokeObjectURL(url);
		}
		width = img.naturalWidth || SVG_FALLBACK_SIZE;
		height = img.naturalHeight || SVG_FALLBACK_SIZE;
		source = img;
	} else {
		const bitmap = await createImageBitmap(new Blob([bytes]));
		width = bitmap.width;
		height = bitmap.height;
		source = bitmap;
		release = () => bitmap.close();
	}
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
	ctx.drawImage(source, 0, 0, width, height);
	release();
	return ctx.getImageData(0, 0, width, height);
}

/** Colours of the difference view. */
const ADDED = [46, 204, 113];
const REMOVED = [231, 76, 60];
const CHANGED = [255, 159, 26];

/**
 * Two images aligned at the top left and the pixels that differ between
 * them, for side-by-side, difference, swipe and fade views.
 */
export class CompareModel {
	a = $state.raw<ImageData | undefined>(undefined);
	b = $state.raw<ImageData | undefined>(undefined);
	diff = $state.raw<DiffResult | undefined>(undefined);
	/** How much a channel may differ (0 to 255) before a pixel counts as changed. */
	threshold = $state(0);
	error = $state<string | undefined>(undefined);
	/** Canvases for drawing, rebuilt when the images or the threshold change. */
	canvasA: HTMLCanvasElement | undefined;
	canvasB: HTMLCanvasElement | undefined;
	highlight: HTMLCanvasElement | undefined;
	difference: HTMLCanvasElement | undefined;
	revision = $state(0);

	constructor(
		public left: CompareSource,
		public right: CompareSource
	) {}

	async load(): Promise<void> {
		this.error = undefined;
		try {
			const [a, b] = await Promise.all([this.left.load().then((bytes) => decode(bytes, this.left.path)), this.right.load().then((bytes) => decode(bytes, this.right.path))]);
			this.a = a;
			this.b = b;
			this.canvasA = this.#canvas(a);
			this.canvasB = this.#canvas(b);
			this.compute();
		} catch (error) {
			this.error = error instanceof Error ? error.message : nativeErrorMessage(error);
		}
	}

	swap(): void {
		[this.left, this.right] = [this.right, this.left];
		[this.a, this.b] = [this.b, this.a];
		[this.canvasA, this.canvasB] = [this.canvasB, this.canvasA];
		this.compute();
	}

	setThreshold(value: number): void {
		this.threshold = Math.max(0, Math.min(255, Math.round(value)));
		this.compute();
	}

	#canvas(data: ImageData): HTMLCanvasElement {
		const c = document.createElement('canvas');
		c.width = data.width;
		c.height = data.height;
		c.getContext('2d')!.putImageData(data, 0, 0);
		return c;
	}

	compute(): void {
		const { a, b } = this;
		if (!a || !b) return;
		const diff = diffPixels(a, b, this.threshold);
		this.diff = diff;
		const { width, height, mask } = diff;

		// Red marks over changed pixels, for the side-by-side and swipe views.
		const highlight = new ImageData(width, height);
		// Difference view: unchanged pixels faded to grey, changes coloured by kind.
		const difference = new ImageData(width, height);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const p = y * width + x;
				const o = p * 4;
				const inA = x < a.width && y < a.height;
				const inB = x < b.width && y < b.height;
				const ai = (y * a.width + x) * 4;
				const bi = (y * b.width + x) * 4;
				const alphaA = inA ? a.data[ai + 3]! : 0;
				const alphaB = inB ? b.data[bi + 3]! : 0;
				if (mask[p]) {
					highlight.data.set([255, 0, 64, 150], o);
					const color = alphaA === 0 ? ADDED : alphaB === 0 ? REMOVED : CHANGED;
					difference.data.set([color[0]!, color[1]!, color[2]!, 255], o);
				} else if (inB && alphaB) {
					const v = 0.299 * b.data[bi]! + 0.587 * b.data[bi + 1]! + 0.114 * b.data[bi + 2]!;
					const faded = 160 + v * 0.35;
					difference.data.set([faded, faded, faded, Math.round(alphaB * 0.5)], o);
				}
			}
		}
		this.highlight = this.#canvas(highlight);
		this.difference = this.#canvas(difference);
		this.revision++;
	}

	/** Pixels where a side has no image count as changed too. */
	get total(): number {
		return this.diff ? this.diff.width * this.diff.height : 0;
	}
}

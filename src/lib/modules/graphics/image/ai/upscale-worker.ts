/// <reference lib="webworker" />
/**
 * Makes a picture twice as large with Swin2SR (transformers.js on ONNX
 * Runtime Web), off the main thread. The model is downloaded from Hugging
 * Face on first use and kept in the browser cache; the picture never leaves
 * the device.
 *
 * In:  { width, height, pixels: Uint8ClampedArray (RGBA) }
 * Out: { type: 'progress', loaded, total } while downloading
 *      { type: 'part', done, count }
 *      { type: 'done', pixels: Uint8ClampedArray (RGBA, twice the size) }
 *      { type: 'error', message }
 */
import { pipeline, RawImage } from '@huggingface/transformers';
import { prepareEngine } from '#lib/core/ml/runtime.ts';
import { tiles } from './tiles';

const MODEL = 'Xenova/swin2SR-classical-sr-x2-64';
const SIZE = 192;
const OVERLAP = 8;

type Upscaler = (image: RawImage) => Promise<RawImage | RawImage[]>;

async function load(): Promise<Upscaler> {
	const progress_callback = (p: { status: string; loaded?: number; total?: number }) => {
		if (p.status === 'progress' && p.total) self.postMessage({ type: 'progress', loaded: p.loaded ?? 0, total: p.total });
	};
	if (await prepareEngine()) {
		try {
			return (await pipeline('image-to-image', MODEL, { device: 'webgpu', dtype: 'fp32', progress_callback })) as unknown as Upscaler;
		} catch {
			// The processor does it, more slowly.
		}
	}
	return (await pipeline('image-to-image', MODEL, { device: 'wasm', dtype: 'q8', progress_callback })) as unknown as Upscaler;
}

self.onmessage = async (event: MessageEvent<{ width: number; height: number; pixels: Uint8ClampedArray }>) => {
	const { width, height, pixels } = event.data;
	try {
		const upscaler = await load();
		const out = new Uint8ClampedArray(width * height * 16);
		const list = tiles(width, height, SIZE, OVERLAP);
		self.postMessage({ type: 'part', done: 0, count: list.length });
		for (const [i, t] of list.entries()) {
			const rgb = new Uint8ClampedArray(t.w * t.h * 3);
			for (let y = 0, o = 0; y < t.h; y++)
				for (let x = 0, p = ((t.y + y) * width + t.x) * 4; x < t.w; x++, p += 4) {
					rgb[o++] = pixels[p]!;
					rgb[o++] = pixels[p + 1]!;
					rgb[o++] = pixels[p + 2]!;
				}
			const result = await upscaler(new RawImage(rgb, t.w, t.h, 3));
			// The model fills parts up to a size it likes, on the right and below.
			const big = Array.isArray(result) ? result[0]! : result;
			if (big.width < t.w * 2 || big.height < t.h * 2) throw new Error('The model gave a picture of the wrong size');
			const { keep } = t;
			for (let y = 0; y < keep.h * 2; y++) {
				let from = (((keep.y - t.y) * 2 + y) * big.width + (keep.x - t.x) * 2) * big.channels;
				let to = ((keep.y * 2 + y) * width * 2 + keep.x * 2) * 4;
				for (let x = 0; x < keep.w * 2; x++, from += big.channels, to += 4) {
					out[to] = big.data[from]!;
					out[to + 1] = big.data[from + 1]!;
					out[to + 2] = big.data[from + 2]!;
					out[to + 3] = 255;
				}
			}
			self.postMessage({ type: 'part', done: i + 1, count: list.length });
		}
		self.postMessage({ type: 'done', pixels: out }, [out.buffer]);
	} catch (error) {
		self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
	}
};

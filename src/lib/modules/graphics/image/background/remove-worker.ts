/// <reference lib="webworker" />
/**
 * Finds the foreground of a picture with BRIA's RMBG-1.4 segmentation model
 * (transformers.js on ONNX Runtime Web), off the main thread. The model is
 * downloaded from Hugging Face on first use and kept in the browser cache;
 * the ONNX Runtime WebAssembly ships with the app. WebGPU runs it in about
 * a second; WebAssembly is the fallback.
 *
 * In:  { id, width, height, pixels: Uint8ClampedArray (RGBA) }
 * Out: { id, type: 'progress', loaded, total, file }
 *      { id, type: 'done', mask: Uint8Array (one byte per pixel), device }
 *      { id, type: 'error', message }
 */
import { AutoModel, AutoProcessor, RawImage, type PreTrainedModel, type Processor } from '@huggingface/transformers';
import { prepareEngine } from '#lib/core/ml/runtime.ts';

const MODEL = 'briaai/RMBG-1.4';

interface Loaded {
	model: PreTrainedModel;
	processor: Processor;
	device: string;
}

let loading: Promise<Loaded> | undefined;

function load(report: (file: string, loaded: number, total: number) => void): Promise<Loaded> {
	loading ??= (async () => {
		const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
			if (p.status === 'progress' && p.total) report(p.file ?? '', p.loaded ?? 0, p.total);
		};
		const processor = await AutoProcessor.from_pretrained(MODEL, {
			// RMBG-1.4's own preprocessing (from its model card).
			config: {
				do_normalize: true,
				do_pad: false,
				do_rescale: true,
				do_resize: true,
				image_mean: [0.5, 0.5, 0.5],
				feature_extractor_type: 'ImageFeatureExtractor',
				image_std: [1, 1, 1],
				resample: 2,
				rescale_factor: 1 / 255,
				size: { width: 1024, height: 1024 }
			}
		} as never);
		const webgpu = await prepareEngine(true);
		const attempts: { device: 'webgpu' | 'wasm'; dtype: 'fp16' | 'q8' }[] = webgpu
			? [
					{ device: 'webgpu', dtype: 'fp16' },
					{ device: 'wasm', dtype: 'q8' }
				]
			: [{ device: 'wasm', dtype: 'q8' }];
		let lastError: unknown;
		for (const { device, dtype } of attempts) {
			try {
				const model = await AutoModel.from_pretrained(MODEL, { config: { model_type: 'custom' } as never, device, dtype, progress_callback });
				return { model, processor, device };
			} catch (error) {
				lastError = error;
			}
		}
		throw lastError;
	})();
	loading.catch(() => (loading = undefined));
	return loading;
}

self.onmessage = async (event: MessageEvent<{ id: number; width: number; height: number; pixels: Uint8ClampedArray }>) => {
	const { id, width, height, pixels } = event.data;
	try {
		const { model, processor, device } = await load((file, loaded, total) => self.postMessage({ id, type: 'progress', file, loaded, total }));
		self.postMessage({ id, type: 'running' });
		const image = new RawImage(pixels, width, height, 4);
		const { pixel_values } = await processor(image);
		const { output } = await model({ input: pixel_values });
		const small = RawImage.fromTensor(output[0].mul(255).to('uint8'));
		const full = await small.resize(width, height);
		const mask = new Uint8Array(full.data.length === width * height ? full.data : full.data.filter((_, i) => i % full.channels === 0));
		self.postMessage({ id, type: 'done', mask, device }, [mask.buffer]);
	} catch (error) {
		self.postMessage({ id, type: 'error', message: error instanceof Error ? error.message : String(error) });
	}
};

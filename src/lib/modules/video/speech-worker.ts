/// <reference lib="webworker" />
/**
 * Turns speech into text with OpenAI's Whisper (transformers.js on ONNX
 * Runtime Web), off the main thread. The model is downloaded from Hugging
 * Face on first use and kept in the browser cache; sound never leaves the
 * device. As in Remove Background: WebGPU where it is there, WebAssembly
 * otherwise.
 *
 * In:  { model, language, samples: Float32Array (16 kHz mono, 30 s at most) }
 * Out: { type: 'progress', file, loaded, total } while downloading
 *      { type: 'running' }
 *      { type: 'done', chunks: [{ timestamp: [start, end], text }], language }
 *      { type: 'error', message }
 */
import { pipeline, Tensor, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { prepareEngine } from '#lib/core/ml/runtime.ts';

let loading: Promise<AutomaticSpeechRecognitionPipeline> | undefined;

function load(name: string): Promise<AutomaticSpeechRecognitionPipeline> {
	loading ??= (async () => {
		const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
			if (p.status === 'progress' && p.total) self.postMessage({ type: 'progress', file: p.file ?? '', loaded: p.loaded ?? 0, total: p.total });
		};
		if (await prepareEngine(true)) {
			try {
				return await pipeline('automatic-speech-recognition', name, { device: 'webgpu', dtype: 'fp16', progress_callback });
			} catch {
				// The processor does it, more slowly.
			}
		}
		return pipeline('automatic-speech-recognition', name, { device: 'wasm', dtype: 'q8', progress_callback });
	})();
	loading.catch(() => (loading = undefined));
	return loading;
}

/** transformers.js takes English when no language is given, so the first step of Whisper is done here: the likeliest language token. */
async function detect(recognizer: AutomaticSpeechRecognitionPipeline, samples: Float32Array): Promise<string> {
	const model = recognizer.model as unknown as {
		generation_config: { decoder_start_token_id: number; lang_to_id: Record<string, number> };
		(inputs: Record<string, unknown>): Promise<{ logits: Tensor }>;
	};
	const { decoder_start_token_id, lang_to_id } = model.generation_config;
	const { input_features } = await (recognizer.processor as unknown as (samples: Float32Array) => Promise<{ input_features: Tensor }>)(samples);
	const { logits } = await model({ input_features, decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(decoder_start_token_id)]), [1, 1]) });
	const scores = logits.to('float32').data as Float32Array;
	let best = 'en';
	let top = -Infinity;
	for (const [token, id] of Object.entries(lang_to_id))
		if (scores[id]! > top) {
			top = scores[id]!;
			best = token.slice(2, -2);
		}
	return best;
}

self.onmessage = async (event: MessageEvent<{ model: string; language: string; samples: Float32Array }>) => {
	const { model, samples } = event.data;
	try {
		const recognizer = await load(model);
		self.postMessage({ type: 'running' });
		const language = event.data.language || (await detect(recognizer, samples));
		const output = await recognizer(samples, { return_timestamps: true, language, task: 'transcribe' });
		const result = Array.isArray(output) ? output[0]! : output;
		self.postMessage({ type: 'done', chunks: result.chunks ?? [{ timestamp: [0, null], text: result.text }], language });
	} catch (error) {
		self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
	}
};

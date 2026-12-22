/**
 * Sets up transformers.js for a worker: models come from Hugging Face once
 * and stay in the browser cache; the engine (ONNX Runtime) ships with the
 * app. Which files the imports below are differs per target (`onnxRuntime`
 * in vite.config.ts): the app has one engine for everything, the web version
 * a small one with WebGPU for browsers that can run it and a plain one.
 */
import { env } from '@huggingface/transformers';
import gpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import gpuMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import plainWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import plainMjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import { graphicsCard } from './gpu';

env.allowLocalModels = false;
env.useBrowserCache = true;
// Kept in the library's cache the engine would start from a blob URL, which our content security policy blocks.
env.useWasmCache = false;

/** Picks the engine; before the first model is loaded. True when models can run on the graphics card. */
export async function prepareEngine(half = false): Promise<boolean> {
	const gpu = await graphicsCard(half);
	const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } };
	if (onnx.wasm) {
		const url = (path: string) => new URL(path, self.location.href).href;
		onnx.wasm.wasmPaths = gpu ? { wasm: url(gpuWasm), mjs: url(gpuMjs) } : { wasm: url(plainWasm), mjs: url(plainMjs) };
		// Threads need cross-origin isolation, which the app does not have.
		if (!self.crossOriginIsolated) onnx.wasm.numThreads = 1;
	}
	return gpu;
}

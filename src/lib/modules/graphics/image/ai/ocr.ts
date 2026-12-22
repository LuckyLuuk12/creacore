import { createWorker, OEM } from 'tesseract.js';
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import english from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import dutch from '@tesseract.js-data/nld/4.0.0_best_int/nld.traineddata.gz?url';

/** Text in pictures, read on this device by Tesseract. Everything it needs ships with the app. */

export type OcrLanguage = 'eng' | 'nld';
const DATA: Record<OcrLanguage, string> = { eng: english, nld: dutch };

const absolute = (url: string) => new URL(url, location.href).href;

export interface TextReader {
	read(picture: HTMLCanvasElement): Promise<string>;
	close(): Promise<void>;
}

/** `progress`: 0 to 1, for the picture being read. */
export async function textReader(language: OcrLanguage, progress?: (fraction: number) => void): Promise<TextReader> {
	const worker = await createWorker(language, OEM.LSTM_ONLY, {
		workerPath: absolute(workerUrl),
		corePath: absolute(coreUrl),
		// Tesseract adds "/eng.traineddata.gz"; behind a # that is not part of the address.
		langPath: `${absolute(DATA[language])}#`,
		cacheMethod: 'none',
		workerBlobURL: false,
		logger: (m) => m.status === 'recognizing text' && progress?.(m.progress),
		errorHandler: () => undefined
	});
	return {
		read: async (picture) => tidy((await worker.recognize(picture)).data.text),
		close: async () => void (await worker.terminate())
	};
}

/** Small text reads better enlarged; transparent pixels would read as black. */
export function prepare(source: HTMLCanvasElement | HTMLImageElement, width: number, height: number): HTMLCanvasElement {
	const scale = Math.min(4000 / Math.max(width, height), Math.max(1, Math.min(3, 1600 / Math.max(width, height))));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(width * scale));
	canvas.height = Math.max(1, Math.round(height * scale));
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
	return canvas;
}

function tidy(text: string): string {
	return text.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

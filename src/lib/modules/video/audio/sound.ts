/**
 * Sounds read into memory for the views and for tuning. Each file is read
 * once; a tuned version is the file with only the moved stretches replaced,
 * so changing one note is quick.
 */
import { importBytes } from '#lib/app/native-project.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { mediaUrl } from '../media';
import { NOTE_RATE, type Heard } from './notes';
import type { Shift } from './tune';
import type { Loudness, Results, Task } from './work';

export const RATE = 48000;
/** Longer sounds would take too much memory. */
export const LONGEST = 60 * 60;

let worker: Worker | undefined;
let next = 0;
const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();

function work<K extends Task['kind']>(task: Extract<Task, { kind: K }>): Promise<Results[K]> {
	if (!worker) {
		worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = (event: MessageEvent<{ id: number; result?: never; error?: string }>) => {
			const { id, result, error } = event.data;
			const promise = waiting.get(id);
			waiting.delete(id);
			if (error !== undefined) promise?.reject(new Error(error));
			else promise?.resolve(result as never);
		};
		worker.onerror = (event) => {
			for (const { reject } of waiting.values()) reject(new Error(event.message || 'The sound could not be worked on.'));
			waiting.clear();
			worker?.terminate();
			worker = undefined;
		};
	}
	const id = next++;
	return new Promise((resolve, reject) => {
		waiting.set(id, { resolve, reject });
		worker!.postMessage({ id, task });
	});
}

/** Keeps the last few results; failures are tried again. */
function remember<T>(most: number, make: (key: string) => Promise<T>): (key: string) => Promise<T> {
	const known = new Map<string, Promise<T>>();
	return (key) => {
		let result = known.get(key);
		if (result) known.delete(key);
		else {
			result = make(key);
			result.catch(() => known.delete(key));
		}
		known.set(key, result);
		if (known.size > most) known.delete(known.keys().next().value!);
		return result;
	};
}

async function decode(path: string, channels: number, rate: number): Promise<AudioBuffer> {
	const response = await fetch(await mediaUrl(path));
	return new OfflineAudioContext(channels, 1, rate).decodeAudioData(await response.arrayBuffer());
}

/** The sound in one channel, at `NOTE_RATE`. */
export const monoOf = remember(4, async (path) => {
	const buffer = await decode(path, 1, NOTE_RATE);
	const mono = new Float32Array(buffer.length);
	for (let c = 0; c < buffer.numberOfChannels; c++) {
		const data = buffer.getChannelData(c);
		for (let i = 0; i < mono.length; i++) mono[i]! += data[i]! / buffer.numberOfChannels;
	}
	return mono;
});

const fullOf = remember(2, async (path) => {
	const buffer = await decode(path, 2, RATE);
	const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c));
	return { channels, whole: pcm(channels) };
});

const heard = remember(6, async (key) => {
	const [a4, path] = JSON.parse(key) as [number, string];
	return work<'hear'>({ kind: 'hear', samples: await monoOf(path), a4 });
});
export const heardIn = (path: string, a4 = 440): Promise<Heard> => heard(JSON.stringify([a4, path]));
export const spectrumOf = remember(4, async (path) => work<'spectrum'>({ kind: 'spectrum', samples: await monoOf(path) }));
export const loudnessOf = remember(6, async (path): Promise<Loudness> => work<'loudness'>({ kind: 'loudness', channels: (await fullOf(path)).channels, rate: RATE }));

// ---- tuned versions --------------------------------------------------------------

/** 16-bit samples, channels in turn. */
export function pcm(channels: Float32Array[]): Int16Array<ArrayBuffer> {
	const count = channels.length;
	const out = new Int16Array((channels[0]?.length ?? 0) * count);
	channels.forEach((data, c) => {
		for (let i = 0; i < data.length; i++) out[i * count + c] = Math.max(-32768, Math.min(32767, Math.round(data[i]! * 32767)));
	});
	return out;
}

/** The first 44 bytes of a WAV file. */
export function wavHead(samples: number, channels: number, rate: number): Uint8Array<ArrayBuffer> {
	const view = new DataView(new ArrayBuffer(44));
	const bytes = samples * 2;
	const text = (at: number, s: string) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + bytes, true);
	text(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, channels, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * channels * 2, true);
	view.setUint16(32, channels * 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, bytes, true);
	return new Uint8Array(view.buffer);
}

const MARGIN = 8192;

/** One moved stretch, as 16-bit samples. */
const stretch = remember(400, async (key) => {
	const [path, from, to, cents] = JSON.parse(key) as [string, number, number, number];
	const { channels } = await fullOf(path);
	const begin = Math.max(0, Math.round(from * RATE) - MARGIN);
	const end = Math.min(channels[0]!.length, Math.round(to * RATE) + MARGIN);
	const parts = channels.map((c) => c.slice(begin, end));
	const shifts = [{ from: from - begin / RATE, to: to - begin / RATE, cents }];
	const tuned = await work<'tune'>({ kind: 'tune', channels: parts, rate: RATE, shifts });
	const first = Math.round(from * RATE);
	return { first, samples: pcm(tuned.map((c) => c.slice(first - begin, Math.max(first, Math.min(channels[0]!.length, Math.round(to * RATE))) - begin))) };
});

/** The file as a WAV with its `shifts` done. */
export async function tunedWav(path: string, shifts: readonly Shift[]): Promise<Blob> {
	const { channels, whole } = await fullOf(path);
	const count = channels.length;
	const parts: BlobPart[] = [wavHead(whole.length, count, RATE)];
	let at = 0;
	const moved = await Promise.all(shifts.filter((s) => s.from * RATE < channels[0]!.length).map((s) => stretch(JSON.stringify([path, s.from, s.to, s.cents]))));
	for (const { first, samples } of moved) {
		const begin = first * count;
		if (begin > at) parts.push(whole.subarray(at, begin));
		parts.push(samples);
		at = begin + samples.length;
	}
	parts.push(whole.subarray(at));
	return new Blob(parts, { type: 'audio/wav' });
}

/** A URL of the tuned file for a player; `release` it when done. */
const tuned = new Map<string, { url: Promise<string>; uses: number }>();
export function useTuned(path: string, shifts: readonly Shift[]): { url: Promise<string>; release: () => void } {
	const key = JSON.stringify([path, shifts]);
	let entry = tuned.get(key);
	if (!entry) {
		entry = { url: tunedWav(path, shifts).then((blob) => URL.createObjectURL(blob)), uses: 0 };
		entry.url.catch(() => tuned.delete(key));
		tuned.set(key, entry);
	}
	const mine = entry;
	mine.uses++;
	return {
		url: mine.url,
		release: () => {
			// A moment later: undo and redo often come back to it.
			setTimeout(() => {
				if (--mine.uses > 0) return;
				if (tuned.get(key) === mine) tuned.delete(key);
				void mine.url.then((url) => URL.revokeObjectURL(url)).catch(() => {});
			}, 5000);
		}
	};
}

/** For the export: a file (desktop) or a URL (browser) with the tuned sound. */
export async function tunedSource(path: string, shifts: readonly Shift[]): Promise<string> {
	const blob = await tunedWav(path, shifts);
	return isTauri() ? importBytes(new Uint8Array(await blob.arrayBuffer()), 'tuned.wav') : URL.createObjectURL(blob);
}

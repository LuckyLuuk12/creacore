/**
 * Speech to captions, on this device: the sound of a file as samples, cut
 * into stretches with speech, and a Whisper model in a worker
 * (`speech-worker.ts`) that turns each into text with times.
 */
import { readBytes } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { readable, type Cue } from './captions';

export const RATE = 16000;
/** Whisper hears 30 seconds at a time. */
const MAX_PIECE = 28;

export type SpeechQuality = 'fast' | 'accurate';
export const QUALITIES: { id: SpeechQuality; label: string; model: string; size: string }[] = [
	{ id: 'fast', label: 'Fast', model: 'onnx-community/whisper-base', size: '80 to 150 MB' },
	{ id: 'accurate', label: 'Accurate', model: 'onnx-community/whisper-small', size: '250 to 490 MB' }
];

export const LANGUAGES: [string, string][] = [
	['', 'Detect the language'],
	['en', 'English'],
	['nl', 'Dutch'],
	['de', 'German'],
	['fr', 'French'],
	['es', 'Spanish'],
	['it', 'Italian'],
	['pt', 'Portuguese'],
	['pl', 'Polish'],
	['sv', 'Swedish'],
	['da', 'Danish'],
	['no', 'Norwegian'],
	['fi', 'Finnish'],
	['cs', 'Czech'],
	['tr', 'Turkish'],
	['el', 'Greek'],
	['uk', 'Ukrainian'],
	['ru', 'Russian'],
	['ar', 'Arabic'],
	['hi', 'Hindi'],
	['ja', 'Japanese'],
	['ko', 'Korean'],
	['zh', 'Chinese']
];

/** Mono samples at 16 kHz of part of a file. */
async function samplesOf(path: string, start: number, seconds: number): Promise<Float32Array> {
	if (isTauri() && !isRemotePath(path)) {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		const pcm = new Int16Array(await invoke<ArrayBuffer>('video_speech_samples', { path, start, seconds }));
		return Float32Array.from(pcm, (v) => v / 32768);
	}
	// Decoding resamples to the rate of the context.
	const context = new OfflineAudioContext(1, 1, RATE);
	const buffer = await context.decodeAudioData(await readBytes(path));
	const from = Math.floor(start * RATE);
	const mono = new Float32Array(Math.max(0, Math.min(buffer.length - from, Math.ceil(seconds * RATE))));
	for (let c = 0; c < buffer.numberOfChannels; c++) {
		const channel = buffer.getChannelData(c);
		for (let i = 0; i < mono.length; i++) mono[i]! += channel[from + i]! / buffer.numberOfChannels;
	}
	return mono;
}

export interface Piece {
	/** Sample indexes. */
	from: number;
	to: number;
}

/**
 * The stretches of sound that may hold speech, none longer than Whisper
 * hears at once. Silence is left out, as Whisper makes up words for it, and
 * long stretches are cut where they are quietest, so between words.
 */
export function speechPieces(samples: Float32Array, rate = RATE): Piece[] {
	const step = Math.round(rate * 0.03);
	const count = Math.floor(samples.length / step);
	const level = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		let sum = 0;
		for (let j = i * step; j < (i + 1) * step; j++) sum += samples[j]! * samples[j]!;
		level[i] = Math.sqrt(sum / step);
	}
	const sorted = Float32Array.from(level).sort();
	const noise = sorted[Math.floor(count * 0.1)] ?? 0;
	const loud = sorted[Math.floor(count * 0.95)] ?? 0;
	// Well above the background, but low enough for quiet speech in a loud file.
	const threshold = Math.max(0.0015, Math.min(noise * 2.5, loud * 0.3), loud * 0.04);
	const frames = (seconds: number) => Math.round((seconds * rate) / step);
	const [gap, margin, longest] = [frames(0.7), frames(0.25), frames(MAX_PIECE)];

	const runs: { from: number; to: number }[] = [];
	for (let i = 0; i < count; i++) {
		if (level[i]! < threshold) continue;
		const last = runs.at(-1);
		if (last && i - last.to <= gap) last.to = i + 1;
		else runs.push({ from: i, to: i + 1 });
	}
	const spoken = runs.filter((r) => r.to - r.from >= frames(0.15)).map((r) => ({ from: Math.max(0, r.from - margin), to: Math.min(count, r.to + margin) }));

	const cut: { from: number; to: number }[] = [];
	for (const run of spoken) {
		let from = run.from;
		while (run.to - from > longest) {
			let quietest = from + longest;
			for (let i = from + Math.floor(longest / 2); i < from + longest; i++) if (level[i]! < (level[quietest] ?? Infinity)) quietest = i;
			cut.push({ from, to: quietest });
			from = quietest;
		}
		cut.push({ from, to: run.to });
	}
	// Short stretches close together are heard as one, which gives the model context.
	const joined: { from: number; to: number }[] = [];
	for (const piece of cut) {
		const last = joined.at(-1);
		if (last && piece.to - last.from <= longest && piece.from - last.to < frames(3)) last.to = piece.to;
		else joined.push({ ...piece });
	}
	return joined.map((p) => ({ from: p.from * step, to: Math.min(samples.length, p.to * step) }));
}

/** Text the model writes over music and noise rather than speech: "[Music]", "(applause)", "♪". */
const notSpeech = (text: string) => !text.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫\s.,!?-]/g, '');

/** Cleans what the model returned for a piece of `length` seconds. Times come back within the piece and in order. */
export function cleanChunks(chunks: { timestamp: [number | null, number | null]; text: string }[], length: number): Cue[] {
	const out: Cue[] = [];
	for (const chunk of chunks) {
		const text = chunk.text.trim();
		if (!text || notSpeech(text)) continue;
		// Stuck models repeat one line over and over.
		if (out.length > 1 && out.at(-1)!.text === text && out.at(-2)!.text === text) continue;
		const start = Math.min(length, Math.max(chunk.timestamp[0] ?? 0, out.at(-1)?.end ?? 0));
		const end = Math.min(length, chunk.timestamp[1] ?? length);
		if (end - start < 0.05) continue;
		out.push({ start, end, text });
	}
	return out;
}

export interface SpeechJob {
	path: string;
	/** Seconds in the source. */
	start: number;
	end: number;
	quality: SpeechQuality;
	/** Two-letter code; empty to detect. */
	language: string;
	onStage: (stage: string, progress: number) => void;
	/** Captions of the source between two times, as each piece is done. */
	onCaptions: (from: number, to: number, cues: Cue[]) => void;
	signal: AbortSignal;
}

export async function recognize(job: SpeechJob): Promise<{ found: number }> {
	const { signal } = job;
	job.onStage('Reading the sound', 0);
	const samples = await samplesOf(job.path, job.start, job.end - job.start);
	signal.throwIfAborted();
	const pieces = speechPieces(samples);
	if (!pieces.length) return { found: 0 };
	const worker = new Worker(new URL('./speech-worker.ts', import.meta.url), { type: 'module' });
	const model = QUALITIES.find((q) => q.id === job.quality)!.model;
	let found = 0;
	let language = job.language;
	const files = new Map<string, { loaded: number; total: number }>();
	try {
		for (const [i, piece] of pieces.entries()) {
			const part = samples.slice(piece.from, piece.to);
			const result = await new Promise<{ chunks: Parameters<typeof cleanChunks>[0]; language: string }>((resolve, reject) => {
				const abort = () => reject(signal.reason);
				signal.addEventListener('abort', abort, { once: true });
				worker.onerror = (e) => reject(new Error(e.message || 'Speech recognition stopped'));
				worker.onmessage = ({ data }) => {
					if (data.type === 'progress') {
						// The small files come first and would show as finished.
						if (data.total < 5e6) return;
						files.set(data.file, { loaded: data.loaded, total: data.total });
						const all = [...files.values()];
						const fraction = all.reduce((s, f) => s + f.loaded, 0) / all.reduce((s, f) => s + f.total, 0);
						// From the network or, after the first time, from this device.
						job.onStage(fraction < 1 ? 'Loading the model' : 'Starting the model', fraction);
					} else if (data.type === 'running') job.onStage('Listening', i / pieces.length);
					else {
						signal.removeEventListener('abort', abort);
						if (data.type === 'done') resolve(data);
						else reject(new Error(data.message));
					}
				};
				worker.postMessage({ model, language, samples: part }, [part.buffer]);
			});
			// Decided once: a later piece with few words is easily taken for another language.
			language ||= result.language;
			const offset = job.start + piece.from / RATE;
			const cues = readable(cleanChunks(result.chunks, (piece.to - piece.from) / RATE)).map((c) => ({ ...c, start: c.start + offset, end: c.end + offset }));
			found += cues.length;
			job.onCaptions(offset, job.start + piece.to / RATE, cues);
			job.onStage('Listening', (i + 1) / pieces.length);
		}
	} finally {
		worker.terminate();
	}
	return { found };
}

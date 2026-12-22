/**
 * Turns live tracks (screen, camera, microphone) into a file. Frames and
 * sound are encoded with WebCodecs (mediabunny) and go to the file while
 * recording, so length is not limited by memory.
 */
import type { AudioCodec, CanvasSource, MediaStreamAudioTrackSource, MediaStreamVideoTrackSource, VideoCodec } from 'mediabunny';
import { openStream } from '#lib/app/native-project.ts';

/** A picture that is drawn by us, frame by frame. */
export interface Drawing {
	canvas: HTMLCanvasElement;
	width: number;
	height: number;
}

export type Quality = 'low' | 'medium' | 'high' | 'veryHigh';

export interface Recording {
	path: string;
	/** Adds the drawing as it is now, at a time in seconds. */
	frame(time: number, duration: number): void;
	/** Frames left out because encoding could not keep up. */
	dropped(): number;
	/** Bytes written so far. */
	bytes(): number;
	pause(): void;
	resume(): void;
	/** Finishes the file. */
	stop(): Promise<void>;
	/** Rejects when recording breaks off, for example because the disk is full. */
	failed: Promise<never>;
}

/** Whether this webview has what recording needs. */
export const canRecord = () => typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
export const canRecordScreen = () => canRecord() && !!navigator.mediaDevices?.getDisplayMedia;

/** Sizes must be even for H.264. */
export function evenSize(width: number, height: number, largest: number): { width: number; height: number } {
	const scale = Math.min(1, largest / Math.max(width, height, 1));
	return { width: Math.max(2, Math.round((width * scale) / 2) * 2), height: Math.max(2, Math.round((height * scale) / 2) * 2) };
}

export function recordingName(kind: string, date: Date, ext: string): string {
	const two = (n: number) => String(n).padStart(2, '0');
	return `${kind} ${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}.${two(date.getMinutes())}.${two(date.getSeconds())}.${ext}`;
}

export interface Plan {
	ext: 'mp4' | 'webm' | 'm4a';
	video?: { codec: VideoCodec; width: number; height: number };
	audio?: { codec: AudioCodec };
	quality: Quality;
}

const isTrack = (v: MediaStreamTrack | Drawing | undefined): v is MediaStreamTrack => !!v && 'kind' in v;
const qualityOf = (m: typeof import('mediabunny'), quality: Quality) => ({ low: m.QUALITY_LOW, medium: m.QUALITY_MEDIUM, high: m.QUALITY_HIGH, veryHigh: m.QUALITY_VERY_HIGH })[quality];

/** Picks a file format this device can encode; MP4 with H.264 and AAC where possible, as it opens everywhere. */
export async function planFor(video: MediaStreamTrack | Drawing | undefined, audio: MediaStreamTrack | undefined, fps: number, quality: Quality = 'high'): Promise<Plan> {
	const m = await import('mediabunny');
	const settings = isTrack(video) ? video.getSettings() : video;
	const size = settings ? evenSize(settings.width ?? 1280, settings.height ?? 720, 3840) : undefined;
	const videoCodec = size ? await m.getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { ...size, frameRate: fps, quality: qualityOf(m, quality) }) : undefined;
	if (size && !videoCodec) throw new Error('This device cannot encode video.');
	const mp4 = !videoCodec || videoCodec === 'avc';
	const audioCodec = audio ? await m.getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus'], { numberOfChannels: 2, sampleRate: 48000, quality: m.QUALITY_HIGH }) : undefined;
	if (audio && !audioCodec) throw new Error('This device cannot encode sound.');
	return {
		ext: !videoCodec ? 'm4a' : mp4 ? 'mp4' : 'webm',
		video: size && videoCodec ? { codec: videoCodec, ...size } : undefined,
		audio: audioCodec ? { codec: audioCodec } : undefined,
		quality
	};
}

/**
 * `began` (a `performance.now()`) is the moment files recorded together count
 * from, so that they line up although their first frames do not come at once.
 */
export async function startRecording(path: string, plan: Plan, video: MediaStreamTrack | Drawing | undefined, audio: MediaStreamTrack | undefined, began?: number): Promise<Recording> {
	const m = await import('mediabunny');
	const file = await openStream(path);
	let bytes = 0;
	const output = new m.Output({
		format: plan.ext === 'webm' ? new m.WebMOutputFormat() : new m.Mp4OutputFormat({ fastStart: false }),
		target: new m.StreamTarget(new WritableStream({ write: (chunk) => ((bytes = Math.max(bytes, chunk.position + chunk.data.length)), file.write(chunk.position, chunk.data)), close: () => file.close(), abort: () => file.abort() }), { chunked: true, chunkSize: 4 * 1024 * 1024 })
	});
	// mediabunny counts from the first frame of a file and has no option for this.
	if (began !== undefined) (output as unknown as { _firstMediaStreamTimestamp: number })._firstMediaStreamTimestamp = began / 1000;
	const sources: (MediaStreamVideoTrackSource | MediaStreamAudioTrackSource)[] = [];
	let drawn: CanvasSource | undefined;
	try {
		if (video && !isTrack(video) && plan.video) {
			drawn = new m.CanvasSource(video.canvas, { codec: plan.video.codec, quality: qualityOf(m, plan.quality), keyFrameInterval: 2, latencyMode: 'realtime' });
			output.addVideoTrack(drawn);
		} else if (isTrack(video) && plan.video) {
			const { codec, width, height } = plan.video;
			// A window that changes size keeps its shape inside the first size.
			const source = new m.MediaStreamVideoTrackSource(video as never, { codec, quality: qualityOf(m, plan.quality), keyFrameInterval: 2, sizeChangeBehavior: 'contain', transform: { width, height, alpha: 'discard' } });
			output.addVideoTrack(source);
			sources.push(source);
		}
		if (audio && plan.audio) {
			const source = new m.MediaStreamAudioTrackSource(audio as never, { codec: plan.audio.codec, quality: m.QUALITY_HIGH });
			output.addAudioTrack(source);
			sources.push(source);
		}
		await output.start();
	} catch (error) {
		await output.cancel().catch(() => {});
		await file.abort().catch(() => {});
		throw error;
	}
	let waiting = 0;
	let dropped = 0;
	let last = -1;
	let fail = (_: unknown) => {};
	const drawing = new Promise<never>((_, reject) => (fail = reject));
	const failed = Promise.race([drawing, ...sources.map((s) => s.errorPromise)]) as Promise<never>;
	failed.catch(() => {});
	return {
		path,
		failed,
		dropped: () => dropped,
		bytes: () => bytes,
		frame: (time, duration) => {
			if (!drawn || time <= last) return;
			// Encoders take a moment to start.
			if (waiting >= 24) return void dropped++;
			last = time;
			waiting++;
			drawn.add(time, duration).then(() => waiting--, fail);
		},
		pause: () => sources.forEach((s) => s.pause()),
		resume: () => sources.forEach((s) => s.resume()),
		stop: () => output.finalize()
	};
}

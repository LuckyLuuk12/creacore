/**
 * Turns live tracks (screen, camera, microphone) into a file. Frames and
 * sound are encoded with WebCodecs (mediabunny) and go to the file while
 * recording, so length is not limited by memory.
 */
import type { AudioCodec, MediaStreamAudioTrackSource, MediaStreamVideoTrackSource, VideoCodec } from 'mediabunny';
import { openStream } from '#lib/app/native-project.ts';

export interface Recording {
	path: string;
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
}

/** Picks a file format this device can encode; MP4 with H.264 and AAC where possible, as it opens everywhere. */
export async function planFor(video: MediaStreamTrack | undefined, audio: MediaStreamTrack | undefined, fps: number): Promise<Plan> {
	const m = await import('mediabunny');
	const settings = video?.getSettings();
	const size = settings ? evenSize(settings.width ?? 1280, settings.height ?? 720, 3840) : undefined;
	const videoCodec = size ? await m.getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { ...size, frameRate: fps, quality: m.QUALITY_HIGH }) : undefined;
	if (size && !videoCodec) throw new Error('This device cannot encode video.');
	const mp4 = !videoCodec || videoCodec === 'avc';
	const audioCodec = audio ? await m.getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus'], { numberOfChannels: 2, sampleRate: 48000, quality: m.QUALITY_HIGH }) : undefined;
	if (audio && !audioCodec) throw new Error('This device cannot encode sound.');
	return {
		ext: !videoCodec ? 'm4a' : mp4 ? 'mp4' : 'webm',
		video: size && videoCodec ? { codec: videoCodec, ...size } : undefined,
		audio: audioCodec ? { codec: audioCodec } : undefined
	};
}

export async function startRecording(path: string, plan: Plan, video: MediaStreamTrack | undefined, audio: MediaStreamTrack | undefined): Promise<Recording> {
	const m = await import('mediabunny');
	const file = await openStream(path);
	const output = new m.Output({
		format: plan.ext === 'webm' ? new m.WebMOutputFormat() : new m.Mp4OutputFormat({ fastStart: false }),
		target: new m.StreamTarget(new WritableStream({ write: (chunk) => file.write(chunk.position, chunk.data), close: () => file.close(), abort: () => file.abort() }), { chunked: true, chunkSize: 4 * 1024 * 1024 })
	});
	const sources: (MediaStreamVideoTrackSource | MediaStreamAudioTrackSource)[] = [];
	try {
		if (video && plan.video) {
			const { codec, width, height } = plan.video;
			// A window that changes size keeps its shape inside the first size.
			const source = new m.MediaStreamVideoTrackSource(video as never, { codec, quality: m.QUALITY_HIGH, keyFrameInterval: 2, sizeChangeBehavior: 'contain', transform: { width, height, alpha: 'discard' } });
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
	const failed = Promise.race(sources.map((s) => s.errorPromise)) as Promise<never>;
	failed.catch(() => {});
	return {
		path,
		failed,
		pause: () => sources.forEach((s) => s.pause()),
		resume: () => sources.forEach((s) => s.resume()),
		stop: () => output.finalize()
	};
}

/** One sound of several (microphone, computer), or the only one as it is. */
export function mixSounds(tracks: MediaStreamTrack[]): { track: MediaStreamTrack | undefined; close: () => void } {
	if (tracks.length < 2) return { track: tracks[0], close: () => {} };
	const context = new AudioContext({ sampleRate: 48000 });
	const out = context.createMediaStreamDestination();
	for (const track of tracks) context.createMediaStreamSource(new MediaStream([track])).connect(out);
	void context.resume();
	return { track: out.stream.getAudioTracks()[0], close: () => void context.close() };
}

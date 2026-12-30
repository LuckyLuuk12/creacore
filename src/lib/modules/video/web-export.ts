/**
 * Exports the video editor's timeline in the browser (the web version,
 * docs/decisions/0044), where FFmpeg is not available. It follows the same
 * flattened timeline and rules as the desktop export (video.rs):
 * - pictures: every frame is drawn on a canvas, black first, then the clips
 *   in track order, each cropped, scaled, coloured, turned, flipped and
 *   faded as its geometry says (or fitted into the frame without one);
 * - sound: the clips are mixed offline with Web Audio, with the same
 *   equalizer filters as the preview, their volume and volume points;
 * - encoding: WebCodecs through mediabunny, into MP4, WebM, MOV or MKV with
 *   the first codecs the browser can encode, or WAV for sound alone.
 * Differences: a sped-up sound changes pitch (there is no offline time
 * stretching in browsers), and GIF and MP3 need the desktop app.
 */
import { mediaUrl } from '#lib/app/media-url.ts';
import { applyKey, applyMatrix, basicMatrix, sharpen, vignette } from '#lib/core/color/tone.ts';
import { writeBytes } from '#lib/app/native-project.ts';
import type { CaptionStrip } from './captions';
import { pointAt } from './motion';
import type { ExportClip, ExportGeometry } from './timeline';

interface FlatProject {
	width: number;
	height: number;
	fps: number;
	duration: number;
	clips: ExportClip[];
	captions?: CaptionStrip;
}

const RATE = 48000;

/** Formats the browser can write. */
export const WEB_EXPORT_FORMATS = new Set(['mp4', 'webm', 'mov', 'mkv', 'wav', 'm4a', 'ogg']);

const clipLength = (c: ExportClip) => (c.out - c.in) / Math.max(0.01, c.speed);

/** How visible a clip is at `t`, from its fades (as in the preview and video.rs). */
export function fadeFactor(g: ExportGeometry | undefined, local: number, length: number): number {
	if (!g) return 1;
	let f = 1;
	if (g.fadeIn > 0) f = Math.min(f, Math.max(0, local / Math.min(g.fadeIn, length)));
	if (g.fadeOut > 0) f = Math.min(f, Math.max(0, (length - local) / Math.min(g.fadeOut, length)));
	return f;
}

/** CSS filter of a picture's colour and blur, as video.rs approximates it with FFmpeg. */
export function canvasFilter(g: ExportGeometry): string {
	const parts: string[] = [];
	if (Math.abs(g.brightness - 1) > 1e-6) parts.push(`brightness(${Math.max(0, g.brightness)})`);
	if (Math.abs(g.contrast - 1) > 1e-6) parts.push(`contrast(${Math.max(0, g.contrast)})`);
	if (Math.abs(g.saturation - 1) > 1e-6) parts.push(`saturate(${Math.max(0, g.saturation)})`);
	if (g.blur > 0) parts.push(`blur(${g.blur}px)`);
	return parts.join(' ') || 'none';
}

// ---- sound ----------------------------------------------------------------------

async function decode(context: BaseAudioContext, source: string, cache: Map<string, Promise<AudioBuffer | undefined>>): Promise<AudioBuffer | undefined> {
	let buffer = cache.get(source);
	if (!buffer) {
		buffer = (async () => {
			const url = /^(data|blob):/.test(source) ? source : await mediaUrl(source);
			const data = await (await fetch(url)).arrayBuffer();
			return context.decodeAudioData(data);
		})().catch(() => undefined);
		cache.set(source, buffer);
	}
	return buffer;
}

/** Quiet and loud speech closer together; the desktop export has FFmpeg do it (video.rs). */
export function evenOut(context: BaseAudioContext): DynamicsCompressorNode {
	return new DynamicsCompressorNode(context, { threshold: -36, knee: 20, ratio: 6, attack: 0.005, release: 0.25 });
}

/** The mixed sound of the timeline, stereo at 48 kHz. */
async function mix(project: FlatProject, total: number): Promise<AudioBuffer> {
	const context = new OfflineAudioContext(2, Math.max(1, Math.ceil(total * RATE)), RATE);
	const buffers = new Map<string, Promise<AudioBuffer | undefined>>();
	for (const clip of project.clips) {
		if (clip.kind !== 'audio') continue;
		const buffer = await decode(context, clip.source, buffers);
		if (!buffer) continue;
		const node = new AudioBufferSourceNode(context, { buffer, playbackRate: Math.max(0.01, clip.speed) });
		const eq = clip.eq ?? { low: 0, mid: 0, high: 0 };
		// The same crossovers as the preview and video.rs.
		const low = new BiquadFilterNode(context, { type: 'lowshelf', frequency: 250, gain: eq.low });
		const mid = new BiquadFilterNode(context, { type: 'peaking', frequency: 1000, Q: 0.7, gain: eq.mid });
		const high = new BiquadFilterNode(context, { type: 'highshelf', frequency: 4000, gain: eq.high });
		const volume = new GainNode(context, { gain: Math.max(0, clip.volume) });
		const envelope = new GainNode(context, { gain: 1 });
		const points = [...(clip.envelope ?? [])].sort((a, b) => a.t - b.t);
		if (points.length) {
			envelope.gain.setValueAtTime(Math.max(0, points[0]!.gain), clip.start);
			for (const p of points) envelope.gain.linearRampToValueAtTime(Math.max(0, p.gain), clip.start + Math.max(0, p.t));
		}
		if (clip.even) node.connect(evenOut(context)).connect(low);
		else node.connect(low);
		low.connect(mid).connect(high).connect(volume).connect(envelope).connect(context.destination);
		node.start(clip.start, Math.max(0, clip.in), Math.max(0, clip.out - clip.in));
	}
	return context.startRendering();
}

/** 16-bit PCM WAV of a rendered buffer. */
export function wavOf(buffer: AudioBuffer): Uint8Array {
	const channels = buffer.numberOfChannels;
	const frames = buffer.length;
	const bytes = new Uint8Array(44 + frames * channels * 2);
	const view = new DataView(bytes.buffer);
	const text = (at: number, s: string) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + frames * channels * 2, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, channels, true);
	view.setUint32(24, buffer.sampleRate, true);
	view.setUint32(28, buffer.sampleRate * channels * 2, true);
	view.setUint16(32, channels * 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, frames * channels * 2, true);
	const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
	let at = 44;
	for (let i = 0; i < frames; i++) {
		for (let c = 0; c < channels; c++) {
			const s = Math.max(-1, Math.min(1, data[c]![i]!));
			view.setInt16(at, s < 0 ? s * 0x8000 : s * 0x7fff, true);
			at += 2;
		}
	}
	return bytes;
}

// ---- pictures -------------------------------------------------------------------

type Drawable = {
	element: CanvasImageSource;
	width: number;
	height: number;
	/** Gives the frame for a time in the source; frames are asked for in order. */
	frameAt?: (time: number) => Promise<void>;
	release?: () => void;
};

/** Frames decoded with WebCodecs, in order and without the player (which a background tab throttles). */
async function decoded(url: string, times: number[]): Promise<Drawable | undefined> {
	const m = await import('mediabunny');
	const input = new m.Input({ source: new m.BlobSource(await (await fetch(url)).blob()), formats: m.ALL_FORMATS });
	const track = await input.getPrimaryVideoTrack();
	if (!track || !(await track.canDecode())) {
		input.dispose();
		return undefined;
	}
	const frames = new m.CanvasSink(track, { poolSize: 2 }).canvasesAtTimestamps(times);
	const d: Drawable = {
		element: document.createElement('canvas'),
		width: track.displayWidth || 1,
		height: track.displayHeight || 1,
		frameAt: async () => {
			const next = await frames.next();
			if (!next.done && next.value) d.element = next.value.canvas;
		},
		release: () => {
			void frames.return();
			input.dispose();
		}
	};
	return d;
}

async function load(clip: ExportClip, times: number[]): Promise<Drawable | undefined> {
	const url = clip.source.startsWith('data:') ? clip.source : await mediaUrl(clip.source);
	if (clip.kind === 'image') {
		const image = new Image();
		image.src = url;
		await image.decode();
		return { element: image, width: image.naturalWidth || 1, height: image.naturalHeight || 1 };
	}
	const fast = await decoded(url, times).catch(() => undefined);
	if (fast) return fast;
	const video = document.createElement('video');
	video.muted = true;
	video.preload = 'auto';
	video.src = url;
	await new Promise<void>((resolve, reject) => {
		video.onloadeddata = () => resolve();
		video.onerror = () => reject(new Error(`This browser cannot play ${clip.source.split(/[\\/]/).pop()}`));
	});
	return {
		element: video,
		width: video.videoWidth || 1,
		height: video.videoHeight || 1,
		frameAt: (time) => seek(video, time),
		release: () => {
			video.removeAttribute('src');
			video.load();
		}
	};
}

/** The player's fallback for formats WebCodecs cannot read. */
function seek(video: HTMLVideoElement, time: number): Promise<void> {
	const target = Math.max(0, Math.min(time, (Number.isFinite(video.duration) ? video.duration : time) - 0.001));
	if (Math.abs(video.currentTime - target) < 1e-4 && video.readyState >= 2) return Promise.resolve();
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, 5000);
		video.addEventListener(
			'seeked',
			() => {
				clearTimeout(timer);
				resolve();
			},
			{ once: true }
		);
		video.currentTime = target;
	});
}

let workshop: HTMLCanvasElement | undefined;

/** The visible part of a frame with the effects that a canvas filter does not have, in the order of `cssFilter`. */
function finished(d: Drawable, g: ExportGeometry): HTMLCanvasElement {
	const canvas = (workshop ??= document.createElement('canvas'));
	canvas.width = g.width;
	canvas.height = g.height;
	const c = canvas.getContext('2d', { willReadFrequently: true })!;
	const basic = canvasFilter({ ...g, blur: 0 });
	if (!g.key) c.filter = basic;
	c.drawImage(d.element, g.cropX * d.width, g.cropY * d.height, g.cropW * d.width, g.cropH * d.height, 0, 0, g.width, g.height);
	const image = c.getImageData(0, 0, g.width, g.height);
	if (g.key) {
		applyKey(image.data, g.key);
		applyMatrix(image.data, basicMatrix(g.brightness, g.contrast, g.saturation));
	}
	if (g.tone) applyMatrix(image.data, g.tone);
	if (g.sharpen) sharpen(image, g.sharpen);
	if (g.vignette) vignette(image, g.vignette);
	c.putImageData(image, 0, 0);
	return canvas;
}

function draw(context: CanvasRenderingContext2D, d: Drawable, clip: ExportClip, local: number, frame: { width: number; height: number }): void {
	const g = clip.geometry;
	context.save();
	if (!g) {
		// Fitted into the frame, centred (video.rs: scale with force_original_aspect_ratio=decrease).
		const scale = Math.min(frame.width / d.width, frame.height / d.height);
		const w = d.width * scale;
		const h = d.height * scale;
		context.drawImage(d.element, (frame.width - w) / 2, (frame.height - h) / 2, w, h);
		context.restore();
		return;
	}
	const m = g.motion?.length ? pointAt(g.motion, local) : { cx: g.cx, cy: g.cy, rotation: g.rotation, opacity: g.opacity, scale: 1 };
	context.globalAlpha = Math.max(0, Math.min(1, m.opacity)) * fadeFactor(g, local, clipLength(clip));
	const special = g.key || g.tone || g.sharpen || g.vignette ? finished(d, g) : undefined;
	context.filter = special ? (g.blur > 0 ? `blur(${g.blur}px)` : 'none') : canvasFilter(g);
	context.translate(m.cx, m.cy);
	context.rotate((m.rotation * Math.PI) / 180);
	context.scale((g.flipH ? -1 : 1) * m.scale, (g.flipV ? -1 : 1) * m.scale);
	if (special) context.drawImage(special, -g.width / 2, -g.height / 2);
	else context.drawImage(d.element, g.cropX * d.width, g.cropY * d.height, g.cropW * d.width, g.cropH * d.height, -g.width / 2, -g.height / 2, g.width, g.height);
	context.restore();
}

/** Gives the caption picture for a time; each distinct picture is read once. */
async function captionPictures(strip: CaptionStrip | undefined): Promise<(t: number) => HTMLImageElement | undefined> {
	if (!strip) return () => undefined;
	const images = new Map<string, HTMLImageElement>();
	for (const { source } of strip.frames) {
		if (images.has(source)) continue;
		const image = new Image();
		image.src = source;
		await image.decode();
		images.set(source, image);
	}
	return (t) => {
		const frame = strip.frames.find((f) => t >= f.start && t < f.end);
		return frame && images.get(frame.source);
	};
}

// ---- export ---------------------------------------------------------------------

async function containerFor(ext: string) {
	const m = await import('mediabunny');
	switch (ext) {
		case 'webm':
			return { m, format: new m.WebMOutputFormat(), video: ['vp9', 'vp8', 'av1'] as const, audio: ['opus', 'vorbis'] as const };
		case 'mkv':
			return { m, format: new m.MkvOutputFormat(), video: ['avc', 'vp9', 'hevc', 'av1', 'vp8'] as const, audio: ['aac', 'opus', 'vorbis'] as const };
		case 'mov':
			return { m, format: new m.MovOutputFormat({ fastStart: 'in-memory' }), video: ['avc', 'hevc', 'vp9', 'av1'] as const, audio: ['aac', 'opus'] as const };
		default:
			return { m, format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), video: ['avc', 'hevc', 'vp9', 'av1'] as const, audio: ['aac', 'opus'] as const };
	}
}

/** Renders `project` into `output` in the browser; resolves when the file is written. */
export function exportInBrowser(project: FlatProject, output: string, onProgress: (progress: number) => void): { cancel: () => void; done: Promise<void> } {
	let cancelled = false;
	let cancelOutput: (() => Promise<void>) | undefined;
	const check = () => {
		// `kind` as in errors of the native side.
		if (cancelled) throw Object.assign(new Error('export cancelled'), { kind: 'cancelled' });
	};

	const done = (async () => {
		if (!project.clips.length) throw new Error('the timeline is empty');
		const ext = output.slice(output.lastIndexOf('.') + 1).toLowerCase();
		if (!WEB_EXPORT_FORMATS.has(ext)) throw new Error(`Exporting .${ext} needs the desktop app. Choose MP4, WebM, MOV, MKV, WAV, M4A or OGG.`);
		const total = Math.max(0.04, project.duration);
		const sound = await mix(project, total);
		check();
		onProgress(0.05);
		if (ext === 'wav') {
			await writeBytes(output, wavOf(sound));
			onProgress(1);
			return;
		}
		if (ext === 'm4a' || ext === 'ogg') {
			const m = await import('mediabunny');
			const codec = await m.getFirstEncodableAudioCodec(ext === 'm4a' ? ['aac', 'opus'] : ['opus', 'vorbis'], { numberOfChannels: 2, sampleRate: RATE });
			if (!codec) throw new Error(`This browser cannot encode sound for .${ext}. Try WAV.`);
			const target = new m.BufferTarget();
			const out = new m.Output({ format: ext === 'm4a' ? new m.Mp4OutputFormat({ fastStart: 'in-memory' }) : new m.OggOutputFormat(), target });
			cancelOutput = () => out.cancel();
			const track = new m.AudioBufferSource({ codec, quality: m.QUALITY_HIGH });
			out.addAudioTrack(track);
			await out.start();
			await track.add(sound);
			track.close();
			await out.finalize();
			check();
			await writeBytes(output, new Uint8Array(target.buffer!));
			onProgress(1);
			return;
		}
		if (typeof VideoEncoder === 'undefined') throw new Error('This browser cannot encode video. Try Chrome, Edge or a recent Safari, or the desktop app.');

		const width = Math.max(2, Math.floor(project.width / 2) * 2);
		const height = Math.max(2, Math.floor(project.height / 2) * 2);
		const fps = project.fps > 0 ? project.fps : 30;
		const { m, format, video: videoCodecs, audio: audioCodecs } = await containerFor(ext);
		const videoCodec = await m.getFirstEncodableVideoCodec([...videoCodecs], { width, height });
		if (!videoCodec) throw new Error(`This browser cannot encode video for .${ext}. Try WebM or MP4.`);
		const audioCodec = await m.getFirstEncodableAudioCodec([...audioCodecs], { numberOfChannels: 2, sampleRate: RATE });

		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext('2d', { alpha: false })!;
		const target = new m.BufferTarget();
		const out = new m.Output({ format, target });
		cancelOutput = () => out.cancel();
		const frames = new m.CanvasSource(canvas, { codec: videoCodec, quality: m.QUALITY_HIGH });
		out.addVideoTrack(frames, { frameRate: fps });
		const audioTrack = audioCodec ? new m.AudioBufferSource({ codec: audioCodec, quality: m.QUALITY_HIGH }) : undefined;
		if (audioTrack) out.addAudioTrack(audioTrack);
		await out.start();

		const pictures = project.clips.filter((c) => c.kind !== 'audio').sort((a, b) => a.layer - b.layer || a.start - b.start);
		const count = Math.max(1, Math.ceil(total * fps));
		const isActive = (c: ExportClip, t: number) => t >= c.start && t < c.start + clipLength(c) + (c.hold ?? 0);
		const sourceTime = (c: ExportClip, t: number) => c.in + (t - c.start) * c.speed;
		const captions = await captionPictures(project.captions);
		const loaded = new Map<ExportClip, Promise<Drawable | undefined>>();
		const drawableOf = (clip: ExportClip) => {
			let d = loaded.get(clip);
			if (!d) {
				// Every source time the clip is drawn at, in order, so each frame is decoded once.
				const times: number[] = [];
				for (let i = 0; i < count; i++) if (isActive(clip, i / fps)) times.push(sourceTime(clip, i / fps));
				d = load(clip, times);
				loaded.set(clip, d);
			}
			return d;
		};

		try {
			for (let i = 0; i < count; i++) {
				check();
				const t = i / fps;
				const active = pictures.filter((c) => isActive(c, t));
				const ready = await Promise.all(
					active.map(async (clip) => {
						const d = await drawableOf(clip);
						await d?.frameAt?.(sourceTime(clip, t));
						return d;
					})
				);
				context.fillStyle = '#000';
				context.fillRect(0, 0, width, height);
				active.forEach((clip, k) => {
					const d = ready[k];
					if (d) draw(context, d, clip, t - clip.start, { width, height });
				});
				const caption = captions(t);
				if (caption) context.drawImage(caption, project.captions!.x, project.captions!.y);
				await frames.add(t, 1 / fps);
				onProgress(0.05 + 0.9 * ((i + 1) / count));
			}
			check();
			frames.close();
			if (audioTrack) {
				await audioTrack.add(sound);
				audioTrack.close();
			}
			await out.finalize();
		} catch (error) {
			if (out.state !== 'finalized') await out.cancel().catch(() => undefined);
			throw error;
		} finally {
			for (const d of loaded.values()) void d.then((x) => x?.release?.());
		}
		check();
		if (!target.buffer) throw new Error('The encoder produced no file');
		await writeBytes(output, new Uint8Array(target.buffer));
		onProgress(1);
	})();

	return {
		cancel: () => {
			cancelled = true;
			void cancelOutput?.().catch(() => undefined);
		},
		done
	};
}

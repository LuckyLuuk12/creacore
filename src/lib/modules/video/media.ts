import { mediaUrl } from '#lib/app/media-url.ts';
import { isTauri } from '#lib/core/platform/platform.ts';

export { mediaUrl };
import { basename } from '#lib/core/paths/paths.ts';
import { kindOf, newId, type Asset } from './timeline';

/**
 * Media files for the video editor. Files reach the webview through
 * `#lib/app/media-url.ts`. Probing uses FFmpeg when it is installed, which
 * reads every format; otherwise the webview's own players are asked.
 */

/** Drag data of file paths, shared with the Explorer. */
export const PATHS_MIME = 'application/x-creacore-paths';

interface ProbeResult {
	duration: number;
	width: number;
	height: number;
	hasVideo: boolean;
	hasAudio: boolean;
}

/** Duration and size from the webview's own player (formats it can play only). */
async function probeInWebview(path: string, kind: 'video' | 'audio' | 'image'): Promise<ProbeResult> {
	const url = await mediaUrl(path);
	if (kind === 'image') {
		const image = new Image();
		image.src = url;
		await image.decode();
		return { duration: 0, width: image.naturalWidth, height: image.naturalHeight, hasVideo: true, hasAudio: false };
	}
	const element = document.createElement(kind === 'audio' ? 'audio' : 'video') as HTMLVideoElement;
	element.preload = 'metadata';
	element.muted = true;
	element.src = url;
	await new Promise<void>((resolve, reject) => {
		element.onloadedmetadata = () => resolve();
		element.onerror = () => reject(new Error(`${basename(path)} cannot be played here; install FFmpeg to edit it`));
	});
	// Some files (recorded in browsers, streamed) do not state their length; seeking far ahead finds it.
	if (!Number.isFinite(element.duration) || element.duration <= 0) {
		await new Promise<void>((resolve) => {
			const done = () => resolve();
			element.addEventListener('durationchange', () => Number.isFinite(element.duration) && done());
			element.addEventListener('seeked', done, { once: true });
			setTimeout(done, 5000);
			element.currentTime = 1e7;
		});
	}
	// Only a file at hand is looked into; reading a whole file from the disk for this takes too long.
	let hasAudio = true;
	if (kind === 'video' && url.startsWith('blob:')) {
		const m = await import('mediabunny');
		const input = new m.Input({ source: new m.BlobSource(await (await fetch(url)).blob()), formats: m.ALL_FORMATS });
		hasAudio = await input.getPrimaryAudioTrack().then((t) => !!t, () => true);
	}
	const result = {
		duration: Number.isFinite(element.duration) ? element.duration : 0,
		width: element.videoWidth ?? 0,
		height: element.videoHeight ?? 0,
		hasVideo: kind === 'video',
		// Otherwise the webview cannot tell whether a video has sound; assume it does.
		hasAudio
	};
	element.removeAttribute('src');
	element.load();
	return result;
}

/** Everything the timeline needs to know about a file. */
export async function probe(path: string): Promise<Asset> {
	const kind = kindOf(path);
	if (!kind) throw new Error(`${basename(path)} is not a video, audio or image file`);
	let info: ProbeResult | undefined;
	if (isTauri() && kind !== 'image') {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		info = await invoke<ProbeResult>('video_probe', { path }).catch(() => undefined);
	}
	info ??= await probeInWebview(path, kind);
	// FFmpeg cannot tell the length of some files either; the player finds it by seeking.
	if (kind !== 'image' && !(info.duration > 0)) {
		const played = await probeInWebview(path, kind).catch(() => undefined);
		if (played?.duration) info = { ...info, duration: played.duration };
	}
	const resolved = kind === 'video' && !info.hasVideo ? 'audio' : kind;
	return {
		id: newId('m'),
		path,
		name: basename(path),
		kind: resolved,
		duration: resolved === 'image' ? 0 : info.duration,
		width: info.width,
		height: info.height,
		hasAudio: resolved === 'audio' || (resolved === 'video' && info.hasAudio)
	};
}

export const EXPORT_FORMATS = [
	{ ext: 'mp4', label: 'MP4 video (H.264)' },
	{ ext: 'webm', label: 'WebM video (VP9)' },
	{ ext: 'mov', label: 'QuickTime video' },
	{ ext: 'mkv', label: 'Matroska video' },
	{ ext: 'gif', label: 'Animated GIF (no sound)' },
	{ ext: 'mp3', label: 'MP3 audio only' },
	{ ext: 'wav', label: 'WAV audio only' }
] as const;

export const SOUND_FORMATS = [
	{ ext: 'mp3', label: 'MP3 audio' },
	{ ext: 'wav', label: 'WAV audio (no loss, large)' },
	{ ext: 'flac', label: 'FLAC audio (no loss)' },
	{ ext: 'm4a', label: 'M4A audio (AAC)' },
	{ ext: 'ogg', label: 'Ogg audio' },
	{ ext: 'opus', label: 'Opus audio (small)' }
] as const;

/** Formats for sound alone; the browser cannot write MP3 or FLAC. */
export const soundFormats = () => (isTauri() ? SOUND_FORMATS : SOUND_FORMATS.filter((f) => ['wav', 'm4a', 'ogg'].includes(f.ext)));

/** Formats offered here: the browser cannot write GIF or MP3 (web-export.ts). */
export const exportFormats = () => (isTauri() ? EXPORT_FORMATS : EXPORT_FORMATS.filter((f) => f.ext !== 'gif' && f.ext !== 'mp3'));

/** The small copy the preview plays for a video, if there is one (desktop). */
export async function previewCopy(path: string): Promise<string | undefined> {
	if (!isTauri()) return undefined;
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return (await invoke<string | null>('video_preview_copy', { path, make: false, id: newId('x') }).catch(() => null)) ?? undefined;
}

/** Makes that copy; `signal` stops it. */
export async function makePreviewCopy(path: string, onProgress: (progress: number) => void, signal: AbortSignal): Promise<string> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	const { listen } = await import('@tauri-apps/api/event');
	const id = newId('x');
	const unlisten = await listen<{ id: string; progress: number }>('video://export-progress', (event) => {
		if (event.payload.id === id) onProgress(event.payload.progress);
	});
	const stop = () => void invoke('video_export_cancel', { id });
	signal.addEventListener('abort', stop);
	try {
		return (await invoke<string | null>('video_preview_copy', { path, make: true, id }))!;
	} finally {
		signal.removeEventListener('abort', stop);
		unlisten();
	}
}

/** Renders with FFmpeg (in the browser: WebCodecs); resolves when the file is written. */
export async function exportVideo(project: Parameters<typeof import('./web-export').exportInBrowser>[0], output: string, onProgress: (progress: number) => void): Promise<{ cancel: () => void; done: Promise<void> }> {
	if (!isTauri()) return (await import('./web-export')).exportInBrowser(project, output, onProgress);
	const { invoke } = await import('#lib/core/platform/backend.ts');
	const { listen } = await import('@tauri-apps/api/event');
	const id = newId('x');
	const unlisten = await listen<{ id: string; progress: number }>('video://export-progress', (event) => {
		if (event.payload.id === id) onProgress(event.payload.progress);
	});
	const done = invoke<void>('video_export', { project, output, id }).finally(unlisten);
	return { cancel: () => void invoke('video_export_cancel', { id }), done };
}

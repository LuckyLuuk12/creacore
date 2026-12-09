import { readBytes } from '#lib/app/native-project.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { kindOf, newId, type Asset } from './timeline';

/**
 * Media files for the video editor. In the desktop app files stream through
 * the `media` URL scheme (with seeking) once allowed; the browser preview
 * reads them into blob URLs. Probing uses FFmpeg when it is installed, which
 * reads every format; otherwise the webview's own players are asked.
 */

/** Drag data of file paths, shared with the Explorer. */
export const PATHS_MIME = 'application/x-creacore-paths';

const urls = new Map<string, Promise<string>>();

const MIME: Record<string, string> = {
	mp4: 'video/mp4',
	m4v: 'video/mp4',
	webm: 'video/webm',
	mov: 'video/quicktime',
	ogv: 'video/ogg',
	mp3: 'audio/mpeg',
	wav: 'audio/wav',
	ogg: 'audio/ogg',
	opus: 'audio/ogg',
	flac: 'audio/flac',
	m4a: 'audio/mp4',
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	svg: 'image/svg+xml'
};

export function mediaUrl(path: string): Promise<string> {
	let url = urls.get(path);
	if (!url) {
		url = (async () => {
			if (isTauri()) {
				const { invoke, convertFileSrc } = await import('@tauri-apps/api/core');
				await invoke('media_allow', { paths: [path] });
				return convertFileSrc(path, 'media');
			}
			const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
			return URL.createObjectURL(new Blob([await readBytes(path)], { type: MIME[ext] ?? 'application/octet-stream' }));
		})();
		url.catch(() => urls.delete(path));
		urls.set(path, url);
	}
	return url;
}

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
	const result = {
		duration: Number.isFinite(element.duration) ? element.duration : 0,
		width: element.videoWidth ?? 0,
		height: element.videoHeight ?? 0,
		hasVideo: kind === 'video',
		// The webview cannot tell whether a video has sound; assume it does.
		hasAudio: true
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
		const { invoke } = await import('@tauri-apps/api/core');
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

/** Renders with FFmpeg; resolves when the file is written. */
export async function exportVideo(project: unknown, output: string, onProgress: (progress: number) => void): Promise<{ cancel: () => void; done: Promise<void> }> {
	if (!isTauri()) throw new Error('Exporting video needs the desktop app with FFmpeg.');
	const { invoke } = await import('@tauri-apps/api/core');
	const { listen } = await import('@tauri-apps/api/event');
	const id = newId('x');
	const unlisten = await listen<{ id: string; progress: number }>('video://export-progress', (event) => {
		if (event.payload.id === id) onProgress(event.payload.progress);
	});
	const done = invoke<void>('video_export', { project, output, id }).finally(unlisten);
	return { cancel: () => void invoke('video_export_cancel', { id }), done };
}

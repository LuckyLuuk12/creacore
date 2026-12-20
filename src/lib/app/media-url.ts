import { readBytes } from '#lib/app/native-project.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { isRemotePath } from './remote-fs';

/**
 * URLs for local files the webview shows (videos, sounds, pictures in notes).
 * In the desktop app files stream through the `media` URL scheme, with
 * seeking, once allowed; the browser preview reads them into blob URLs.
 */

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
			// Files on another device arrive over sync, so they play from memory.
			if (isTauri() && !isRemotePath(path)) {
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

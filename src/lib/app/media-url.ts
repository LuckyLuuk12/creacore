import { readBytes } from '#lib/app/native-project.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { isRemotePath } from './remote-fs';
import { fileOf, isWebPath } from './web-fs';

/**
 * URLs for local files the webview shows (videos, sounds, pictures in notes).
 * In the desktop app files stream through the `media` URL scheme, with
 * seeking, once allowed. In a browser, stored files and picked folders give
 * `File` objects that blob URLs point at without copying; others are read
 * into memory.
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

/** Browser files by path: a blob URL stops working once its file is rewritten, so each version gets its own. */
const webUrls = new Map<string, { version: string; url: string }>();

async function webUrl(path: string): Promise<string> {
	const file = await fileOf(path);
	const version = `${file.lastModified}:${file.size}`;
	const known = webUrls.get(path);
	if (known?.version === version) return known.url;
	if (known) URL.revokeObjectURL(known.url);
	const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
	const url = URL.createObjectURL(file.type ? file : new Blob([file], { type: MIME[ext] ?? 'application/octet-stream' }));
	webUrls.set(path, { version, url });
	return url;
}

export function mediaUrl(path: string): Promise<string> {
	if (!isTauri() && isWebPath(path)) return webUrl(path);
	let url = urls.get(path);
	if (!url) {
		url = (async () => {
			// Files on another device arrive over sync, so they play from memory.
			if (isTauri() && !isRemotePath(path)) {
				const { invoke, convertFileSrc } = await import('#lib/core/platform/backend.ts');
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

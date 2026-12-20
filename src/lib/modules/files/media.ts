import { extname } from '#lib/core/paths/paths.ts';

/** Files the media viewer shows: what the webview can display or play itself. */
export const VIEWER_IMAGES = ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif'];
export const VIEWER_VIDEOS = ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'ogv', '3gp'];
export const VIEWER_AUDIO = ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac'];

export type MediaKind = 'image' | 'video' | 'audio';

export function mediaKind(path: string): MediaKind | undefined {
	const ext = extname(path);
	return VIEWER_IMAGES.includes(ext) ? 'image' : VIEWER_VIDEOS.includes(ext) ? 'video' : VIEWER_AUDIO.includes(ext) ? 'audio' : undefined;
}

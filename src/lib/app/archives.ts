import { isTauri } from '#lib/core/platform/platform.ts';
import type { Application } from './application.svelte';
import { isLivePath } from './remote-fs';

/** Kinds of archive that open as folders. All but the zip-based ones need the desktop app's reader (project/unpack.rs). */
export const DEFAULT_ARCHIVES = ['zip', 'jar', 'war', 'ear', 'aar', 'apk', 'whl', 'nupkg', 'vsix', 'mrpack', 'cbz', 'tar', 'tar.gz', 'tgz', 'tar.bz2', 'tbz2', 'tar.xz', 'txz', 'tar.zst', '7z', 'rar', 'cbr'];

/** Kinds whose contents cannot be changed: they would have to be packed again as a whole. */
const FIXED = /\.(tar|tar\.\w+|t[gbx]z2?|7z|rar|cbr|cb7|gz|bz2|xz|zst)$/i;

function archiveOf(app: Application, path: string): string | undefined {
	const configured = app.settings.get('explorer.archivesAsFolders' as never) as unknown;
	const extensions = (Array.isArray(configured) ? (configured as unknown[]) : DEFAULT_ARCHIVES).filter((e): e is string => typeof e === 'string' && !!e);
	if (!extensions.length) return undefined;
	return path
		.split(/[\\/]/)
		.slice(0, -1)
		.find((segment) => extensions.some((e) => segment.length > e.length + 1 && segment.toLowerCase().endsWith(`.${e.toLowerCase()}`)));
}

/**
 * Whether `path` points into an archive browsed as a folder
 * (`C:\work\lib.jar/com/Main.java`): a folder segment carries an archive
 * extension.
 */
export function isInsideArchive(app: Application, path: string): boolean {
	return archiveOf(app, path) !== undefined;
}

/** Whether what an archive holds can be changed; only in zip files, and when the user wants that. */
export function canChangeArchive(app: Application, name: string): boolean {
	return app.settings.get('explorer.changeArchives' as never) !== false && !FIXED.test(name);
}

/** Whether a file in an archive can only be looked at. */
export function isLockedInArchive(app: Application, path: string): boolean {
	const archive = archiveOf(app, path);
	return archive !== undefined && !canChangeArchive(app, archive);
}

/** Whether an editor can only show a file: it is in such an archive, or belongs to the host of a Live Share session (text is edited together there, the rest is viewed). */
export function isReadOnlyPath(app: Application, path: string): boolean {
	return isLivePath(path) || isLockedInArchive(app, path);
}

/** Whether a file is an archive that can be extracted here. The web version reads only zip files. */
export function canExtract(name: string): boolean {
	const lower = name.toLowerCase();
	return [...DEFAULT_ARCHIVES, 'mcpack', 'mcaddon', 'mcworld', 'mctemplate'].some((e) => lower.endsWith(`.${e}`)) && (isTauri() || !FIXED.test(lower));
}

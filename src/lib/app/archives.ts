import type { Application } from './application.svelte';

/** Used when the explorer (which declares the setting) is not loaded. */
const DEFAULT_ARCHIVES = ['zip', 'jar', 'war', 'ear', 'aar', 'apk', 'whl', 'nupkg', 'vsix'];

/**
 * Whether `path` points into a zip-based archive browsed as a folder
 * (`C:\work\lib.jar/com/Main.java`): a folder segment carries an archive
 * extension. Such files are read-only.
 */
export function isInsideArchive(app: Application, path: string): boolean {
	const configured = app.settings.get('explorer.archivesAsFolders' as never) as unknown;
	const extensions = Array.isArray(configured) ? (configured as string[]) : DEFAULT_ARCHIVES;
	if (!extensions.length) return false;
	const segments = path.split(/[\/]/).slice(0, -1);
	return segments.some((segment) => {
		const dot = segment.lastIndexOf('.');
		return dot > 0 && extensions.some((e) => e.toLowerCase() === segment.slice(dot + 1).toLowerCase());
	});
}

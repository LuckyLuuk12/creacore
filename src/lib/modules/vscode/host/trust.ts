import { isUnder } from '#lib/core/paths/paths.ts';

/** Whether a file or folder is one of the trusted folders, or in one. Steps up (`..`) are never trusted. */
export function isTrusted(path: string, folders: unknown): boolean {
	if (!Array.isArray(folders) || path.split(/[\\/]/).includes('..')) return false;
	return folders.some((folder) => typeof folder === 'string' && folder !== '' && isUnder(path, folder));
}

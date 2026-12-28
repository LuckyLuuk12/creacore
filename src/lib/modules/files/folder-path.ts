import { locale, t } from '#lib/i18n/index.ts';
import { filesState } from './state.svelte';

/**
 * Path helpers for the file explorer: parent folders and address bar
 * segments, for Windows (`C:\Users`) and POSIX (`/home/me`) paths.
 */

/**
 * Android's shared storage (`/storage/emulated/0`) and SD cards
 * (`/storage/1A2B-3C4D`): the top of what an app can browse there.
 */
const STORAGE_ROOT = /^\/storage\/(emulated\/\d+|(?!emulated$)[^/]+)$/;

/** The name an Android storage root shows instead of "0". */
export function storageRootName(path: string): string | undefined {
	const trimmed = path.replace(/\/+$/, '');
	if (!STORAGE_ROOT.test(trimmed)) return undefined;
	return trimmed.startsWith('/storage/emulated/') ? 'Internal storage' : trimmed.slice('/storage/'.length);
}

/** Another device's top (`/@device/<id>`): its shared folders. */
const DEVICE_TOP = /^\/@device\/[^/]+$/;

/** The folder containing `path`, or undefined at a drive, file system, Android storage or other device's root. */
export function parentFolder(path: string): string | undefined {
	const trimmed = path.replace(/[\\/]+$/, '');
	if (!trimmed || /^[a-zA-Z]:$/.test(trimmed) || STORAGE_ROOT.test(trimmed) || DEVICE_TOP.test(trimmed)) return undefined;
	const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
	if (index < 0) return undefined;
	const head = trimmed.slice(0, index);
	if (/^[a-zA-Z]:$/.test(head)) return head + '\\';
	return head || '/';
}

export interface Crumb {
	label: string;
	path: string;
}

/** Address bar segments, root first: `C:\a\b` gives `C:`, `a`, `b`. */
export function crumbs(path: string): Crumb[] {
	const out: Crumb[] = [];
	for (let current: string | undefined = path; current; current = parentFolder(current)) {
		const trimmed = current.replace(/[\\/]+$/, '');
		const label = filesState.deviceNames[current] ?? storageRootName(current) ?? (trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) || trimmed || '/');
		out.unshift({ label, path: current });
	}
	return out;
}

/** Readable size: 0 bytes, 12 KB, 3.4 MB. */
export function formatSize(bytes: number): string {
	if (bytes < 1024) return t(`${bytes} bytes`);
	const units = ['KB', 'MB', 'GB', 'TB'];
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value < 10 ? value.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : Math.round(value)} ${units[unit]}`;
}

/** Type column text: "PNG File", "File folder", "File". */
export function typeLabel(name: string, isDir: boolean): string {
	if (isDir) return 'File folder';
	const dot = name.lastIndexOf('.');
	return dot > 0 ? t(`${name.slice(dot + 1).toUpperCase()} File`) : 'File';
}

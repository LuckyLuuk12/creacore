/**
 * Path helpers for the file explorer: parent folders and address bar
 * segments, for Windows (`C:\Users`) and POSIX (`/home/me`) paths.
 */

/** The folder containing `path`, or undefined at a drive or file system root. */
export function parentFolder(path: string): string | undefined {
	const trimmed = path.replace(/[\\/]+$/, '');
	if (!trimmed || /^[a-zA-Z]:$/.test(trimmed)) return undefined;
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
		const label = trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) || trimmed || '/';
		out.unshift({ label, path: current });
	}
	return out;
}

/** Readable size: 0 bytes, 12 KB, 3.4 MB. */
export function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} bytes`;
	const units = ['KB', 'MB', 'GB', 'TB'];
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Type column text: "PNG File", "File folder", "File". */
export function typeLabel(name: string, isDir: boolean): string {
	if (isDir) return 'File folder';
	const dot = name.lastIndexOf('.');
	return dot > 0 ? `${name.slice(dot + 1).toUpperCase()} File` : 'File';
}

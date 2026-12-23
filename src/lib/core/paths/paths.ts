/**
 * Path helpers that work for both Windows (`C:\a\b`) and POSIX (`/a/b`)
 * paths. A path keeps the separator style it already uses.
 */

export function separatorOf(path: string): '\\' | '/' {
	return path.includes('\\') ? '\\' : '/';
}

function lastSeparator(path: string): number {
	return Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
}

export function basename(path: string): string {
	const trimmed = path.replace(/[\\/]+$/, '');
	return trimmed.slice(lastSeparator(trimmed) + 1);
}

/** The folder containing `path`. Drive roots keep their separator (`C:\`). */
export function dirname(path: string): string {
	const index = lastSeparator(path);
	if (index < 0) return path;
	if (index === 0) return path.slice(0, 1);
	const head = path.slice(0, index);
	return /^[a-zA-Z]:$/.test(head) ? head + path[index] : head;
}

export function join(base: string, ...parts: string[]): string {
	const sep = separatorOf(base);
	let result = base.replace(/[\\/]+$/, '');
	for (const part of parts) {
		for (const segment of part.split(/[\\/]+/)) {
			if (!segment || segment === '.') continue;
			if (segment === '..') {
				// Step up, but never above the root ("C:" or "").
				const cut = result.lastIndexOf(sep);
				if (cut > 0 && !/^[A-Za-z]:$/.test(result)) result = result.slice(0, cut);
				continue;
			}
			result += sep + segment;
		}
	}
	return result;
}

/** Extension without the dot, lower-cased; empty for none (".gitignore" has none). */
export function extname(path: string): string {
	const name = basename(path);
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Name without its last extension; ".gitignore" stays whole. */
export function stem(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(0, dot) : name;
}

function normalize(path: string, caseInsensitive: boolean): string {
	const p = path.replace(/\\/g, '/').replace(/\/+$/, '');
	return caseInsensitive ? p.toLowerCase() : p;
}

function isWindowsPath(path: string): boolean {
	return /^[a-zA-Z]:/.test(path) || path.includes('\\');
}

export function samePath(a: string, b: string): boolean {
	const ci = isWindowsPath(a) || isWindowsPath(b);
	return normalize(a, ci) === normalize(b, ci);
}

/** True if `path` is `folder` or inside it. */
export function isUnder(path: string, folder: string): boolean {
	const ci = isWindowsPath(path) || isWindowsPath(folder);
	const p = normalize(path, ci);
	const f = normalize(folder, ci);
	return p === f || p.startsWith(`${f}/`);
}

/** `path` relative to `folder` with forward slashes, or undefined when outside. */
export function relative(folder: string, path: string): string | undefined {
	if (!isUnder(path, folder)) return undefined;
	const f = folder.replace(/[\\/]+$/, '');
	return path
		.slice(f.length)
		.replace(/^[\\/]+/, '')
		.replace(/\\/g, '/');
}

/** Replaces the `from` prefix of `path` with `to` (for renamed folders). */
export function rebase(path: string, from: string, to: string): string {
	if (!isUnder(path, from)) return path;
	const rest = path.slice(from.replace(/[\\/]+$/, '').length);
	return to.replace(/[\\/]+$/, '') + rest;
}

/** Without the paths that lie inside another one: what happens to a folder happens to what is in it. */
export function outermost(paths: readonly string[]): string[] {
	return paths.filter((path, i) => !paths.some((other, j) => i !== j && isUnder(path, other) && (!samePath(path, other) || j < i)));
}

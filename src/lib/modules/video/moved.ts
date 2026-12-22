/** Finding media back after files or whole folders moved. Pure functions. */

import { basename, dirname, join, samePath, separatorOf } from '#lib/core/paths/paths.ts';

const parts = (path: string) => path.split(/[\\/]+/);

/** `path` as seen from `folder`, with `../` where needed; nothing when they share no folder (another drive). */
export function nearTo(folder: string, path: string): string | undefined {
	const a = parts(folder.replace(/[\\/]+$/, ''));
	const b = parts(path);
	let same = 0;
	while (same < a.length && same < b.length - 1 && a[same]!.toLowerCase() === b[same]!.toLowerCase()) same++;
	// Only the root in common (or nothing) says little about belonging together.
	if (same < (a[0] === '' ? 2 : 1)) return undefined;
	return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/');
}

/** Where `near` points from `folder`. */
export function fromNear(folder: string, near: string): string {
	let at = folder;
	const names = near.split('/');
	while (names[0] === '..') {
		at = dirname(at);
		names.shift();
	}
	return join(at, ...names);
}

/** The folders that differ when `from` turned up as `to`: the ends of both paths that are equal are left out. */
export function movedFolder(from: string, to: string): { from: string; to: string } {
	let a = dirname(from);
	let b = dirname(to);
	while (basename(a) && basename(a).toLowerCase() === basename(b).toLowerCase() && !samePath(dirname(a), a) && !samePath(dirname(b), b)) {
		a = dirname(a);
		b = dirname(b);
	}
	return { from: a, to: b };
}

/** Places where a missing file may be, once another one was found: the same move, or next to it. */
export function candidates(missing: string, found: { from: string; to: string }): string[] {
	const moved = movedFolder(found.from, found.to);
	const near = nearTo(moved.from, missing);
	const list = [join(dirname(found.to), basename(missing))];
	if (near && !near.startsWith('..')) list.unshift(fromNear(moved.to, near));
	return [...new Set(list.map((p) => p.replace(/[\\/]/g, separatorOf(found.to))))];
}

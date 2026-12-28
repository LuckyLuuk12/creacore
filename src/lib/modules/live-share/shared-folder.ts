import { deletePaths, listDir, readPart, statPath, writeBytes } from '#lib/app/native-project.ts';
import { toBase64 } from '#lib/app/remote-fs.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { join } from '#lib/core/paths/paths.ts';

export interface RemoteEntry {
	name: string;
	isDir: boolean;
	size: number;
	modified?: number;
}

export interface SharedOptions {
	root: string;
	/** The only file in it that is shared. */
	only?: string;
	/** Names guests do not get to see, with `*` for any text. */
	hidden: string[];
}

const MAX_READ = 4 * 1024 * 1024;

/** `*` stands for any text; capitals make no difference. (`matches` in net/live.rs does the same.) */
export function nameMatches(pattern: string, name: string): boolean {
	const parts = pattern.trim().toLowerCase().split('*');
	const lower = name.toLowerCase();
	if (parts.length === 1) return !!parts[0] && parts[0] === lower;
	if (!lower.startsWith(parts[0]!)) return false;
	let at = parts[0]!.length;
	for (const part of parts.slice(1, -1)) {
		const found = lower.indexOf(part, at);
		if (found < 0) return false;
		at = found + part.length;
	}
	return lower.length - at >= parts.at(-1)!.length && lower.endsWith(parts.at(-1)!);
}

export const parsePatterns = (text: string): string[] =>
	text
		.split(/[\n,]/)
		.map((p) => p.trim())
		.filter(Boolean);

const refuse = (why: string): never => {
	throw new Error(`Not allowed: ${why}`);
};

/**
 * The files guests can reach. In the app the native side does the work and
 * checks every path as it really is on disk (src-tauri/src/net/live.rs). A
 * browser has no links or short names, so checking the names is enough.
 */
export class SharedFolder {
	constructor(readonly options: SharedOptions) {}

	path(rel: string): string {
		return join(this.options.root, rel);
	}

	hides(name: string): boolean {
		return name.toLowerCase() === '.git' || name.toLowerCase().endsWith('.creacore-part') || this.options.hidden.some((p) => nameMatches(p, name));
	}

	/** Whether a path in the folder is one that guests may know about. */
	shows(rel: string): boolean {
		const parts = rel.split('/').filter(Boolean);
		return !parts.some((p) => this.hides(p)) && (!this.options.only || !parts.length || (parts.length === 1 && parts[0] === this.options.only));
	}

	#names(rel: string): string[] {
		const parts = rel.split('/').filter(Boolean);
		if (parts.some((p) => p === '.' || p === '..' || /[\\:\0]/.test(p))) refuse('a path outside the shared folder');
		if (!this.shows(rel)) refuse('the host does not share this');
		return parts;
	}

	async #native<T>(request: Record<string, unknown>): Promise<T> {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		return invoke<T>('live_files', { shared: this.options, request });
	}

	async list(rel: string, showHidden: boolean): Promise<RemoteEntry[]> {
		if (isTauri()) return this.#native({ method: 'list', path: rel, showHidden });
		this.#names(rel);
		const entries = await listDir(this.path(rel), { showHidden: showHidden || !!this.options.only });
		return entries.filter((e) => this.shows(rel ? `${rel}/${e.name}` : e.name)).map(({ name, isDir, size, modified }) => ({ name, isDir, size, modified }));
	}

	async stat(rel: string): Promise<RemoteEntry | null> {
		if (isTauri()) return this.#native({ method: 'stat', path: rel });
		this.#names(rel);
		const entry = await statPath(this.path(rel)).catch(() => null);
		return entry && { name: entry.name, isDir: entry.isDir, size: entry.size, modified: entry.modified };
	}

	/** Base64, as it is sent. */
	async read(rel: string, offset: number, length: number): Promise<{ data: string }> {
		if (isTauri()) return this.#native({ method: 'read', path: rel, offset, length });
		this.#names(rel);
		return { data: toBase64(await readPart(this.path(rel), offset, Math.min(length, MAX_READ))) };
	}

	/** Pieces of a file that is not there yet. */
	async write(rel: string, data: string, first: boolean, last: boolean): Promise<void> {
		if (isTauri()) return this.#native({ method: 'write', path: rel, data, first, last });
		if (this.options.only || !this.#names(rel).length) refuse('the host shares one file');
		if (await this.stat(rel)) throw new Error('A file with that name is there already');
		const parts = first ? [] : (this.#parts.get(rel) ?? refuse('the upload was interrupted'));
		parts.push(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
		if (parts.reduce((n, p) => n + p.length, 0) > 256 * 1024 * 1024) refuse('the file is too large for a browser');
		this.#parts.set(rel, parts);
		if (!last) return;
		this.#parts.delete(rel);
		await writeBytes(this.path(rel), new Uint8Array(await new Blob(parts).arrayBuffer()));
	}
	#parts = new Map<string, Uint8Array<ArrayBuffer>[]>();

	/** Throws unless this can be made, changed or deleted. Returns the name it has on disk, if it is there. */
	async check(rel: string): Promise<string | null> {
		if (isTauri()) return this.#native({ method: 'check', path: rel });
		const parts = this.#names(rel);
		if (!parts.length) refuse('changing the shared folder itself');
		return (await this.stat(rel)) ? parts.join('/') : null;
	}

	async remove(rels: string[]): Promise<void> {
		for (const rel of rels) await this.check(rel);
		await deletePaths(rels.map((r) => this.path(r)), false);
	}
}

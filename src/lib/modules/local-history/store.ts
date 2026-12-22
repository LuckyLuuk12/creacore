import type { OverwriteReason } from '#lib/app/file-operations.ts';
import { fnv1a } from '#lib/app/undo-history.ts';

/** An earlier version of a file: what it held until `time`. */
export interface FileVersion {
	id: string;
	time: number;
	size: number;
	hash: string;
	reason: OverwriteReason;
}

export interface FileHistory {
	path: string;
	/** Newest first. */
	versions: FileVersion[];
}

export interface DeletedFile {
	path: string;
	time: number;
}

/** Where blobs are kept (the app's undo history storage). */
export interface BlobStorage {
	read(key: string): Promise<Uint8Array | undefined>;
	write(key: string, bytes: Uint8Array): Promise<void>;
	delete(key: string): Promise<void>;
}

export interface HistoryLimits {
	/** Versions kept per file. */
	versions: number;
	/** Bytes kept per file, all versions together. */
	bytes: number;
	/** Versions older than this many days go. */
	days: number;
}

const DELETED_KEY = 'versions-deleted';
const MAX_DELETED = 200;
const DAY = 24 * 3600 * 1000;

const pathKey = (path: string) => {
	const p = path.replace(/\\/g, '/');
	return `versions-${fnv1a(p.toLowerCase())}-${fnv1a(p)}`;
};
const versionKey = (id: string) => `version-${id}`;

/** The versions to drop so that `versions` (newest first) stay within the limits; the newest always stays. */
export function expired(versions: FileVersion[], limits: HistoryLimits, now: number): FileVersion[] {
	let bytes = 0;
	return versions.filter((v, i) => {
		bytes += v.size;
		return i > 0 && (i >= limits.versions || bytes > limits.bytes || now - v.time > limits.days * DAY);
	});
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
	return new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)).arrayBuffer());
}

/**
 * Earlier versions of files. Each file has an index of its versions, and
 * each version its own compressed blob, so a rename only moves the index.
 * Changes run one after another; two saves never write one index at once.
 */
export class VersionStore {
	#queue: Promise<unknown> = Promise.resolve();

	constructor(
		private readonly blobs: BlobStorage,
		private readonly limits: () => HistoryLimits,
		private readonly now: () => number = Date.now
	) {}

	#serial<T>(run: () => Promise<T>): Promise<T> {
		const result = this.#queue.then(run);
		this.#queue = result.catch(() => undefined);
		return result;
	}

	async #json<T>(key: string): Promise<T | undefined> {
		const bytes = await this.blobs.read(key);
		if (!bytes?.byteLength) return undefined;
		try {
			return JSON.parse(new TextDecoder().decode(bytes)) as T;
		} catch {
			return undefined;
		}
	}

	#putJson(key: string, value: unknown): Promise<void> {
		return this.blobs.write(key, new TextEncoder().encode(JSON.stringify(value)));
	}

	async versions(path: string): Promise<FileVersion[]> {
		await this.#queue;
		return (await this.#json<FileHistory>(pathKey(path)))?.versions ?? [];
	}

	/** Keeps `bytes` as a version, unless it equals the newest one. Returns whether it was added. */
	add(path: string, bytes: Uint8Array, reason: OverwriteReason): Promise<boolean> {
		return this.#serial(async () => {
			const hash = `${fnv1a(bytes)}-${bytes.byteLength}`;
			const versions = (await this.#json<FileHistory>(pathKey(path)))?.versions ?? [];
			if (reason === 'delete') await this.#remember(path);
			if (versions[0]?.hash === hash) return false;
			const time = this.now();
			const version: FileVersion = { id: `${time.toString(36)}-${crypto.randomUUID().slice(0, 13)}`, time, size: bytes.byteLength, hash, reason };
			await this.blobs.write(versionKey(version.id), await pipe(bytes, new CompressionStream('gzip')));
			const all = [version, ...versions];
			const old = new Set(expired(all, this.limits(), time));
			await this.#putJson(pathKey(path), { path, versions: all.filter((v) => !old.has(v)) } satisfies FileHistory);
			for (const v of old) await this.blobs.delete(versionKey(v.id));
			return true;
		});
	}

	async read(version: FileVersion): Promise<Uint8Array | undefined> {
		const bytes = await this.blobs.read(versionKey(version.id));
		return bytes?.byteLength ? pipe(bytes, new DecompressionStream('gzip')) : undefined;
	}

	/** The history follows a renamed file. A history already at `to` is joined with it. */
	rename(from: string, to: string): Promise<void> {
		return this.#serial(async () => {
			if (pathKey(from) === pathKey(to)) return;
			const moving = await this.#json<FileHistory>(pathKey(from));
			if (!moving?.versions.length) return;
			const there = (await this.#json<FileHistory>(pathKey(to)))?.versions ?? [];
			const versions = [...moving.versions, ...there].sort((a, b) => b.time - a.time);
			await this.#putJson(pathKey(to), { path: to, versions } satisfies FileHistory);
			await this.blobs.delete(pathKey(from));
		});
	}

	clear(path: string): Promise<void> {
		return this.#serial(async () => {
			const history = await this.#json<FileHistory>(pathKey(path));
			for (const v of history?.versions ?? []) await this.blobs.delete(versionKey(v.id));
			await this.blobs.delete(pathKey(path));
			await this.#forget(path);
		});
	}

	// ---- deleted files ------------------------------------------------------------

	async deleted(): Promise<DeletedFile[]> {
		await this.#queue;
		return (await this.#json<DeletedFile[]>(DELETED_KEY)) ?? [];
	}

	async #remember(path: string): Promise<void> {
		const list = ((await this.#json<DeletedFile[]>(DELETED_KEY)) ?? []).filter((d) => d.path !== path);
		await this.#putJson(DELETED_KEY, [{ path, time: this.now() }, ...list].slice(0, MAX_DELETED));
	}

	async #forget(path: string): Promise<void> {
		const list = (await this.#json<DeletedFile[]>(DELETED_KEY)) ?? [];
		if (list.some((d) => d.path === path)) await this.#putJson(DELETED_KEY, list.filter((d) => d.path !== path));
	}

	/** Takes a file off the list of deleted files (it was put back). */
	restored(path: string): Promise<void> {
		return this.#serial(() => this.#forget(path));
	}
}

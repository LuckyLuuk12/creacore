import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import type { Logger } from '#lib/core/logging/log-service.ts';
import { historyDelete, historyPrune, historyRead, historyWrite } from './native-project';

type Serializer = () => Promise<Uint8Array | undefined>;

/** Histories older than this are deleted at startup. */
const MAX_AGE_DAYS = 30;
const SAVE_DELAY = 3000;

/** FNV-1a (32 bit) as hex; stable keys for paths and content checks. */
export function fnv1a(input: string | Uint8Array): string {
	let hash = 0x811c9dc5;
	if (typeof input === 'string') {
		for (let i = 0; i < input.length; i++) {
			hash ^= input.charCodeAt(i);
			hash = Math.imul(hash, 0x01000193);
		}
	} else {
		for (let i = 0; i < input.length; i++) {
			hash ^= input[i]!;
			hash = Math.imul(hash, 0x01000193);
		}
	}
	return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Undo histories by file and editor kind (`text`, `image`), so undo keeps
 * working after a tab is closed and reopened, and after a restart.
 *
 * - While an editor is open it `track`s its file; changes schedule a write.
 * - When it closes it `keep`s the live history in memory, which the next
 *   editor for that file `take`s back without decoding anything.
 * - Otherwise an editor `read`s the stored blob. Editors check that the
 *   file still matches the history before using it.
 *
 * Blobs are written in the background and on shutdown. Memory is cleared
 * when the folder closes; stored blobs expire after a month.
 */
export class UndoHistoryStore {
	#live = new Map<string, unknown>();
	#serializers = new Map<string, Serializer>();
	#pending = new Set<string>();
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly log: Logger) {}

	key(path: string, kind: string): string {
		return `${kind}-${fnv1a(path.replace(/\\/g, '/').toLowerCase())}-${fnv1a(path)}`;
	}

	/** Prunes old blobs; called once at startup. */
	async start(): Promise<void> {
		await historyPrune(MAX_AGE_DAYS).catch((error) => this.log.warn(`Pruning undo histories failed: ${String(error)}`));
	}

	/** Registers the serializer of an open editor's history. */
	track(path: string, kind: string, serialize: Serializer): Disposable {
		const key = this.key(path, kind);
		this.#serializers.set(key, serialize);
		return {
			dispose: () => {
				if (this.#serializers.get(key) === serialize && !this.#live.has(key)) this.#serializers.delete(key);
			}
		};
	}

	/** The history of `path` changed; it is written a few seconds later. */
	changed(path: string, kind: string): void {
		this.#pending.add(this.key(path, kind));
		if (this.#timer) return;
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.#writePending();
		}, SAVE_DELAY);
	}

	/** Keeps a closed editor's history in memory (and writes it out). */
	keep(path: string, kind: string, live: unknown, serialize: Serializer): void {
		const key = this.key(path, kind);
		this.#live.set(key, live);
		this.#serializers.set(key, serialize);
		this.changed(path, kind);
	}

	/** Takes back a history kept by `keep` in this session. */
	take<T>(path: string, kind: string): T | undefined {
		const key = this.key(path, kind);
		const live = this.#live.get(key) as T | undefined;
		this.#live.delete(key);
		return live;
	}

	/** The stored history of `path`, from an earlier session. */
	async read(path: string, kind: string): Promise<Uint8Array | undefined> {
		try {
			return await historyRead(this.key(path, kind));
		} catch (error) {
			this.log.warn(`Reading the undo history of ${path} failed: ${String(error)}`);
			return undefined;
		}
	}

	/** Forgets a history (the file was deleted or the history became invalid). */
	async forget(path: string, kind: string): Promise<void> {
		const key = this.key(path, kind);
		this.#live.delete(key);
		this.#serializers.delete(key);
		this.#pending.delete(key);
		await historyDelete(key).catch(() => undefined);
	}

	/** Drops the in-memory histories (the folder closed). Stored blobs stay. */
	clearMemory(): void {
		this.#live.clear();
	}

	async #writePending(): Promise<void> {
		const keys = [...this.#pending];
		this.#pending.clear();
		for (const key of keys) {
			const serialize = this.#serializers.get(key);
			if (!serialize) continue;
			try {
				const bytes = await serialize();
				if (bytes?.byteLength) await historyWrite(key, bytes);
				else await historyDelete(key);
			} catch (error) {
				this.log.warn(`Writing an undo history failed: ${String(error)}`);
			}
		}
	}

	/** Writes everything that changed (on shutdown). */
	async flush(): Promise<void> {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = undefined;
		await this.#writePending();
	}
}

/**
 * Container for binary histories: `CCH1`, the JSON header's length (u32,
 * little endian), the header, then the chunks it lists by length.
 */
export function packHistory(header: unknown, chunks: Uint8Array[]): Uint8Array {
	const json = new TextEncoder().encode(JSON.stringify({ header, chunks: chunks.map((c) => c.byteLength) }));
	const total = 8 + json.byteLength + chunks.reduce((n, c) => n + c.byteLength, 0);
	const out = new Uint8Array(total);
	out.set([0x43, 0x43, 0x48, 0x31]);
	new DataView(out.buffer).setUint32(4, json.byteLength, true);
	out.set(json, 8);
	let offset = 8 + json.byteLength;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.byteLength;
	}
	return out;
}

export function unpackHistory<H>(bytes: Uint8Array): { header: H; chunks: Uint8Array[] } | undefined {
	if (bytes.byteLength < 8 || bytes[0] !== 0x43 || bytes[1] !== 0x43 || bytes[2] !== 0x48 || bytes[3] !== 0x31) return undefined;
	const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
	try {
		const { header, chunks: sizes } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as { header: H; chunks: number[] };
		let offset = 8 + length;
		const chunks = sizes.map((size) => {
			const chunk = bytes.subarray(offset, offset + size);
			offset += size;
			return chunk;
		});
		return { header, chunks };
	} catch {
		return undefined;
	}
}

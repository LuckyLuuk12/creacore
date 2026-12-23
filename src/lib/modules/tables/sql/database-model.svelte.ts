import { readBytes, statPath, writeBytes } from '#lib/app/native-project.ts';
import type { Step, TableInfo } from './engine';
import type { Calls, Reply } from './worker';

type Result<K extends keyof Calls> = Awaited<ReturnType<Calls[K]>>;

export class Stopped extends Error {}

/**
 * An open SQLite file: read into memory, changed there, and written as a
 * whole on save. A file another program is writing to is only shown.
 */
export class DatabaseModel {
	tables = $state.raw<TableInfo[]>([]);
	error = $state<string>();
	loaded = $state(false);
	/** Why the file cannot be saved over. */
	readOnly = $state<string>();
	undoLabel = $state<string>();
	redoLabel = $state<string>();
	dirty = $state(false);
	/** Counts changes, for views to read again. */
	revision = $state(0);
	working = $state(0);

	#worker: Worker | undefined;
	#waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
	#next = 0;
	#depth = 0;
	#file: Uint8Array = new Uint8Array();
	#journal: { label: string; steps: Step[] }[] = [];
	#stamp: string | undefined;
	/** Changes taken from the journal for a file that is not written yet. */
	#unwritten = false;
	#loading: Promise<void> | undefined;
	#listeners = new Set<() => void>();

	constructor(readonly path: () => string) {}

	onChange(listener: () => void): void {
		this.#listeners.add(listener);
	}

	load(): Promise<void> {
		this.#loading ??= this.#load().catch((error) => void (this.error = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error)));
		return this.#loading;
	}

	/** Reads the file again, dropping changes that were not saved. */
	reload(): Promise<void> {
		this.#end(new Stopped());
		this.#loading = undefined;
		this.#journal = [];
		this.#unwritten = false;
		this.loaded = false;
		this.error = undefined;
		return this.load();
	}

	/** Shows what something else wrote to the file, unless there are changes here that would be lost. */
	async refresh(): Promise<void> {
		if (!this.loaded || this.dirty || this.working) return;
		const stamp = await stampOf(this.path());
		if (stamp && stamp !== this.#stamp && !this.dirty && !this.working) await this.reload();
	}

	async #load(): Promise<void> {
		const path = this.path();
		this.#stamp = await stampOf(path);
		this.#file = new Uint8Array(await readBytes(path));
		this.readOnly = await inUse(path);
		await this.#start();
		this.loaded = true;
	}

	async #start(): Promise<void> {
		this.#worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		this.#worker.onmessage = (event: MessageEvent<Reply>) => this.#answer(event.data);
		this.#worker.onerror = (event) => this.#end(new Error(event.message || 'The database could not be opened.'));
		await this.call('open', this.#file, this.#journal);
		this.tables = await this.call('tables');
		this.revision++;
	}

	#end(error: Error): void {
		this.#worker?.terminate();
		this.#worker = undefined;
		for (const w of this.#waiting.values()) w.reject(error);
		this.#waiting.clear();
		this.working = 0;
	}

	#mark(): void {
		const dirty = this.#depth > 0 || this.#unwritten;
		if (dirty === this.dirty) return;
		this.dirty = dirty;
		for (const l of this.#listeners) l();
	}

	#answer(reply: Reply): void {
		const waiting = this.#waiting.get(reply.id);
		this.#waiting.delete(reply.id);
		this.working = this.#waiting.size;
		this.undoLabel = reply.undo;
		this.redoLabel = reply.redo;
		if (reply.added) this.#journal.push(reply.added);
		this.#journal.length = Math.min(this.#journal.length, reply.depth);
		this.#depth = reply.depth;
		this.#mark();
		if (reply.error !== undefined) waiting?.reject(new Error(reply.error));
		else waiting?.resolve(reply.result as never);
	}

	call<K extends keyof Calls>(call: K, ...args: Parameters<Calls[K]>): Promise<Result<K>> {
		if (!this.#worker) return Promise.reject(new Stopped('The database is closed.'));
		const id = ++this.#next;
		return new Promise((resolve, reject) => {
			this.#waiting.set(id, { resolve, reject });
			this.working = this.#waiting.size;
			this.#worker!.postMessage({ id, call, args });
		});
	}

	/** Runs something that changes the database, then lets the views read it again. */
	async change<K extends keyof Calls>(call: K, ...args: Parameters<Calls[K]>): Promise<Result<K>> {
		const result = await this.call(call, ...args);
		this.tables = await this.call('tables');
		this.revision++;
		return result;
	}

	/** Ends what is running. The database is opened again as it was before that. */
	async stop(): Promise<void> {
		this.#end(new Stopped('Stopped.'));
		await this.#start();
	}

	/** Writes the file; `force` also when something else changed it. */
	async save(target: string, force = false): Promise<'saved' | 'changed'> {
		const path = this.path();
		if (target === path) {
			this.readOnly = await inUse(path);
			if (this.readOnly) throw new Error(this.readOnly);
			if (!force && (await stampOf(path)) !== this.#stamp) return 'changed';
		}
		const before = this.#unwritten;
		this.#unwritten = true;
		const bytes = await this.call('save').catch((error: unknown) => {
			this.#unwritten = before;
			this.#mark();
			throw error;
		});
		// Undo starts anew from this file, so it is also what a stopped query goes back to.
		this.#file = bytes;
		await writeBytes(target, bytes);
		this.#unwritten = false;
		this.#mark();
		this.#stamp = await stampOf(target);
		return 'saved';
	}

	dispose(): void {
		this.#end(new Stopped());
		this.#listeners.clear();
	}
}

const stampOf = async (path: string) => {
	const s = await statPath(path).catch(() => null);
	return s ? `${s.size}:${s.modified ?? ''}` : undefined;
};

/** A log next to the file holds changes that are not in it: writing the file would lose or break them. */
async function inUse(path: string): Promise<string | undefined> {
	for (const end of ['-wal', '-journal']) {
		const log = await statPath(path + end).catch(() => null);
		if (log && log.size > 0) return `Another program is using this database, or did not close it well. Its newest changes are in "${log.name}" and are not shown. Close that program, then reload.`;
	}
	return undefined;
}

/**
 * Abstraction over where application state documents live.
 *
 * In the desktop app this is the Rust `StateStore` (atomic writes in the
 * app config directory). The web version keeps state in IndexedDB; tests
 * use memory.
 */
export interface StateStorage {
	read(key: string): Promise<string | null>;
	write(key: string, contents: string): Promise<void>;
	delete(key: string): Promise<void>;
}

export class MemoryStateStorage implements StateStorage {
	readonly data = new Map<string, string>();

	async read(key: string): Promise<string | null> {
		return this.data.get(key) ?? null;
	}
	async write(key: string, contents: string): Promise<void> {
		this.data.set(key, contents);
	}
	async delete(key: string): Promise<void> {
		this.data.delete(key);
	}
}

export class BrowserStateStorage implements StateStorage {
	constructor(private readonly prefix = 'creacore:') {}

	async read(key: string): Promise<string | null> {
		return localStorage.getItem(this.prefix + key);
	}
	async write(key: string, contents: string): Promise<void> {
		localStorage.setItem(this.prefix + key, contents);
	}
	async delete(key: string): Promise<void> {
		localStorage.removeItem(this.prefix + key);
	}
}

/**
 * The web version: state documents in IndexedDB, which holds far more than
 * localStorage. Documents an older build left in localStorage are moved over
 * when first read.
 */
export class IndexedDbStateStorage implements StateStorage {
	#db: Promise<IDBDatabase> | undefined;

	constructor(
		private readonly name = 'creacore-state',
		private readonly legacyPrefix = 'creacore:'
	) {}

	#open(): Promise<IDBDatabase> {
		this.#db ??= new Promise((resolve, reject) => {
			const open = indexedDB.open(this.name, 1);
			open.onupgradeneeded = () => open.result.createObjectStore('state');
			open.onsuccess = () => resolve(open.result);
			open.onerror = () => reject(open.error);
		});
		return this.#db;
	}

	async #request<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
		const store = (await this.#open()).transaction('state', mode).objectStore('state');
		return new Promise((resolve, reject) => {
			const request = run(store);
			request.onsuccess = () => resolve(request.result as T);
			request.onerror = () => reject(request.error);
		});
	}

	async read(key: string): Promise<string | null> {
		const value = await this.#request<string | undefined>('readonly', (s) => s.get(key));
		if (value !== undefined) return value;
		const legacy = typeof localStorage === 'undefined' ? null : localStorage.getItem(this.legacyPrefix + key);
		if (legacy !== null) {
			await this.write(key, legacy);
			localStorage.removeItem(this.legacyPrefix + key);
		}
		return legacy;
	}
	async write(key: string, contents: string): Promise<void> {
		await this.#request('readwrite', (s) => s.put(contents, key));
	}
	async delete(key: string): Promise<void> {
		await this.#request('readwrite', (s) => s.delete(key));
	}
}

export class TauriStateStorage implements StateStorage {
	async read(key: string): Promise<string | null> {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		return invoke<string | null>('state_read', { key });
	}
	async write(key: string, contents: string): Promise<void> {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		await invoke('state_write', { key, contents });
	}
	async delete(key: string): Promise<void> {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		await invoke('state_delete', { key });
	}
}

/**
 * Storage for secondary windows. Shared preferences (settings, themes,
 * accounts) are read and written as usual, but state that belongs to one
 * window is kept in memory: the main window's open editors, layouts and
 * folder are never overwritten by another window. `fresh` keys start empty
 * instead of from the main window's copy.
 */
export class WindowScopedStorage implements StateStorage {
	readonly #local = new MemoryStateStorage();

	constructor(
		private readonly inner: StateStorage,
		private readonly scoped: ReadonlySet<string>,
		private readonly fresh: ReadonlySet<string> = new Set()
	) {}

	async read(key: string): Promise<string | null> {
		if (this.#local.data.has(key)) return this.#local.read(key);
		if (this.fresh.has(key)) return null;
		return this.inner.read(key);
	}
	async write(key: string, contents: string): Promise<void> {
		if (this.scoped.has(key) || this.fresh.has(key)) return this.#local.write(key, contents);
		return this.inner.write(key, contents);
	}
	async delete(key: string): Promise<void> {
		if (this.scoped.has(key) || this.fresh.has(key)) return this.#local.delete(key);
		return this.inner.delete(key);
	}
}

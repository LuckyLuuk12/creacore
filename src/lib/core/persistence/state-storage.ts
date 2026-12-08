/**
 * Abstraction over where application state documents live.
 *
 * In the desktop app this is the Rust `StateStore` (atomic writes in the
 * app config directory). During plain-browser development and in tests,
 * localStorage or memory implementations are used instead.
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

export class TauriStateStorage implements StateStorage {
	async read(key: string): Promise<string | null> {
		const { invoke } = await import('@tauri-apps/api/core');
		return invoke<string | null>('state_read', { key });
	}
	async write(key: string, contents: string): Promise<void> {
		const { invoke } = await import('@tauri-apps/api/core');
		await invoke('state_write', { key, contents });
	}
	async delete(key: string): Promise<void> {
		const { invoke } = await import('@tauri-apps/api/core');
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

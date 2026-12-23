import type { StateStorage } from './state-storage';

/**
 * Envelope written for every state document. The version lets each document
 * evolve independently: a reader migrates older versions forward and refuses
 * (rather than corrupts) newer ones.
 */
export interface VersionedEnvelope<T> {
	version: number;
	data: T;
}

export interface PersistedDocumentOptions<T> {
	key: string;
	version: number;
	defaults: () => T;
	/** Migrates data written by an older version. Return undefined to discard it. */
	migrate?: (data: unknown, fromVersion: number) => T | undefined;
	/** Validates/normalises loaded data. Throw to treat it as corrupt. */
	validate?: (data: unknown) => T;
	/** Delay before a scheduled save is written. */
	debounceMs?: number;
	onError?: (error: unknown, phase: 'load' | 'save') => void;
}

export type LoadOutcome = 'loaded' | 'missing' | 'migrated' | 'corrupt' | 'newer';

/**
 * A single versioned JSON document in the state store, with debounced saves.
 *
 * Unreadable documents are preserved under `<key>.corrupt` before defaults are
 * used, so a bug or crash can never silently destroy user configuration.
 */
export class PersistedDocument<T> {
	#value: T;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#pendingSave: Promise<void> = Promise.resolve();
	#readOnly = false;
	/** Whether there is something that is not written yet. */
	#changed = false;

	constructor(
		private readonly storage: StateStorage,
		private readonly options: PersistedDocumentOptions<T>
	) {
		this.#value = options.defaults();
	}

	get value(): T {
		return this.#value;
	}

	/** False when the stored document came from a newer app version, or could not be read. */
	get writable(): boolean {
		return !this.#readOnly;
	}

	async load(): Promise<LoadOutcome> {
		const { key, version } = this.options;
		let raw: string | null;
		try {
			raw = await this.#read(key);
		} catch (error) {
			this.options.onError?.(error, 'load');
			// It is there, only out of reach now: the defaults must not go over it.
			this.#readOnly = true;
			return 'missing';
		}
		if (raw === null) return 'missing';

		try {
			const parsed = JSON.parse(raw) as Partial<VersionedEnvelope<unknown>>;
			if (typeof parsed !== 'object' || parsed === null || typeof parsed.version !== 'number') {
				throw new Error('Missing version envelope');
			}
			if (parsed.version > version) {
				// Written by a newer build: keep it intact and don't overwrite it.
				this.#readOnly = true;
				return 'newer';
			}
			if (parsed.version < version) {
				const migrated = this.options.migrate?.(parsed.data, parsed.version);
				if (migrated === undefined) throw new Error(`Cannot migrate from version ${parsed.version}`);
				this.#value = this.options.validate ? this.options.validate(migrated) : migrated;
				this.scheduleSave();
				return 'migrated';
			}
			this.#value = this.options.validate ? this.options.validate(parsed.data) : (parsed.data as T);
			return 'loaded';
		} catch (error) {
			this.options.onError?.(error, 'load');
			try {
				await this.storage.write(`${key}.corrupt`, raw);
			} catch {
				// Best effort only.
			}
			this.#value = this.options.defaults();
			return 'corrupt';
		}
	}

	/** A virus scanner or a backup can hold a file for a moment. */
	async #read(key: string): Promise<string | null> {
		for (let attempt = 1; ; attempt++) {
			try {
				return await this.storage.read(key);
			} catch (error) {
				if (attempt === 3) throw error;
				await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
			}
		}
	}

	set(value: T): void {
		this.#value = value;
		this.scheduleSave();
	}

	update(mutator: (draft: T) => T | void): void {
		const result = mutator(this.#value);
		if (result !== undefined) this.#value = result;
		this.scheduleSave();
	}

	scheduleSave(): void {
		if (this.#readOnly) return;
		this.#changed = true;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.flush();
		}, this.options.debounceMs ?? 300);
	}

	/** Writes pending changes immediately. */
	async flush(): Promise<void> {
		if (this.#timer) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		if (this.#readOnly) return;
		// Another window may have written a newer one in the meantime.
		if (!this.#changed) return this.#pendingSave;
		this.#changed = false;
		const envelope: VersionedEnvelope<T> = { version: this.options.version, data: this.#value };
		const contents = JSON.stringify(envelope, null, '\t');
		// Serialise writes so an older snapshot never lands after a newer one.
		this.#pendingSave = this.#pendingSave
			.catch(() => undefined)
			.then(() => this.storage.write(this.options.key, contents))
			.catch((error: unknown) => {
				this.#changed = true;
				this.options.onError?.(error, 'save');
			});
		await this.#pendingSave;
	}
}

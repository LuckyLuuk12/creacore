import { getPath, setPath, type BindTarget } from './meta-bind';

/** Values of `globalMemory^...` targets: shared by all notes until the app closes. */
const globalMemory = $state<{ values: Record<string, unknown> }>({ values: {} });

export interface BindingHost {
	/** Changes the note's front matter (the preview writes it into the text). */
	setOwn(path: (string | number)[], value: unknown): void;
	/** Front matter of another note, read from its file. */
	readOther(file: string): Promise<Record<string, unknown>>;
	writeOther(file: string, path: (string | number)[], value: unknown): Promise<void>;
	error(title: string, message: string): void;
}

/**
 * Values Meta Bind fields show and change: the note's front matter (kept
 * in step with the text), other notes' front matter, and memory.
 */
export class NoteBindings {
	data = $state<Record<string, unknown>>({});
	#memory = $state<Record<string, unknown>>({});
	#others = $state<Record<string, Record<string, unknown> | undefined>>({});
	#loading = new Set<string>();

	constructor(private readonly host: BindingHost) {}

	get(target: BindTarget): unknown {
		if (target.storage === 'memory') return getPath(this.#memory, target.path);
		if (target.storage === 'globalMemory') return getPath(globalMemory.values, target.path);
		if (target.file) {
			const other = this.#others[target.file];
			if (!other && !this.#loading.has(target.file)) void this.#load(target.file);
			return getPath(other, target.path);
		}
		return getPath(this.data, target.path);
	}

	async #load(file: string): Promise<void> {
		this.#loading.add(file);
		try {
			this.#others = { ...this.#others, [file]: await this.host.readOther(file) };
		} catch (error) {
			this.#others = { ...this.#others, [file]: {} };
			this.host.error(`Could not read "${file}"`, error instanceof Error ? error.message : String(error));
		} finally {
			this.#loading.delete(file);
		}
	}

	async set(target: BindTarget, value: unknown): Promise<void> {
		try {
			if (target.storage === 'memory') this.#memory = setPath(this.#memory, target.path, value);
			else if (target.storage === 'globalMemory') globalMemory.values = setPath(globalMemory.values, target.path, value);
			else if (target.file) {
				this.#others = { ...this.#others, [target.file]: setPath(this.#others[target.file] ?? {}, target.path, value) };
				await this.host.writeOther(target.file, target.path, value);
			} else {
				this.data = setPath(this.data, target.path, value);
				this.host.setOwn(target.path, value);
			}
		} catch (error) {
			this.host.error('Could not change the value', error instanceof Error ? error.message : String(error));
		}
	}

	/** Forgets cached notes, so they are read again (after files change). */
	refresh(): void {
		this.#others = {};
	}
}

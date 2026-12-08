import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import type { Logger } from '#lib/core/logging/log-service.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import type { StateStorage } from '#lib/core/persistence/state-storage.ts';
import type { EditorAreaService, EditorSessionState } from '#lib/workspace/editor-area.svelte.ts';

interface SessionData {
	editors?: EditorSessionState;
}

const SESSION_VERSION = 1;
const SAVE_DELAY = 1000;

/**
 * Persists the editor session (open editors, their layout and the state of
 * restorable documents) so that it survives restarts and crashes. Saves are
 * debounced; `flush()` writes immediately on shutdown.
 */
export class SessionService implements Disposable {
	#doc: PersistedDocument<SessionData>;
	#disposables = new DisposableStore();
	#enabled = true;
	/** Nothing is written before the previous session was restored, so an early save cannot erase it. */
	#restored = false;
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(
		storage: StateStorage,
		private readonly editorArea: EditorAreaService,
		private readonly log: Logger
	) {
		this.#doc = new PersistedDocument<SessionData>(storage, {
			key: 'session',
			version: SESSION_VERSION,
			defaults: () => ({}),
			debounceMs: 0,
			onError: (error, phase) => log.error(`Session ${phase} failed`, error)
		});
	}

	async load(): Promise<void> {
		await this.#doc.load();
	}

	setEnabled(enabled: boolean): void {
		this.#enabled = enabled;
		if (!enabled && this.#restored) this.#doc.set({});
	}

	restoreEditors(): void {
		this.#restored = true;
		const state = this.#doc.value.editors;
		if (!this.#enabled || !state) return;
		try {
			this.editorArea.restore(state);
			this.log.info(`Restored ${state.documents.length} document(s) from the previous session`);
		} catch (error) {
			this.log.error('Restoring the previous session failed', error);
		}
	}

	/** Debounced: serialising the session is deferred until changes settle. */
	scheduleSave(): void {
		if (!this.#enabled || !this.#restored) return;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.flush();
		}, SAVE_DELAY);
	}

	async flush(): Promise<void> {
		if (this.#timer) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		if (!this.#restored) return;
		if (this.#enabled) this.#doc.set({ editors: this.editorArea.serialize() });
		await this.#doc.flush();
	}

	dispose(): void {
		if (this.#timer) clearTimeout(this.#timer);
		this.#disposables.dispose();
	}
}

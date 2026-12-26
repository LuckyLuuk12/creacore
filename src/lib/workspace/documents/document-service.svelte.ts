import type { EventBus } from '#lib/core/events/event-bus.ts';
import { Emitter } from '#lib/core/events/emitter.ts';
import { ChangeTracker } from '#lib/core/events/reactive.ts';
import { SavedText } from './saved-text';
import '../events';

/** How a module asks the workbench to open a document. */
export interface DocumentInit {
	typeId: string;
	title: string;
	/** Location of the backing resource (file path / URI), if any. */
	resource?: string;
	/** The module-owned document model. Opaque to the workbench. */
	model?: unknown;
	dirty?: boolean;
	/** At most one document per key is open, e.g. `settings` or a file path. */
	singletonKey?: string;
	/** Persists the document; absent for documents that cannot be saved. */
	save?: (document: EditorDocument) => Promise<void>;
	/** What the file was when this was read from it, for a document that comes back with unsaved changes. */
	stamp?: string;
	/** Saving does not go over a file that something else can have changed, or looks at that itself. */
	checksFile?: boolean | (() => boolean);
}

/**
 * What a text model can offer so that undoing all edits makes its document
 * saved again. Models with a history of steps report `dirty` themselves.
 */
interface ComparesText {
	readonly text: string;
	readonly saved: SavedText;
}
const comparable = (model: unknown): ComparesText | undefined => ((model as Partial<ComparesText> | undefined)?.saved instanceof SavedText ? (model as ComparesText) : undefined);

let nextDocumentId = 1;

/**
 * Workbench-level wrapper around a module's document model: identity, title
 * and dirty state. Reactive fields use runes so tabs update automatically.
 */
export class EditorDocument {
	readonly id: string;
	readonly typeId: string;
	readonly singletonKey: string | undefined;
	readonly model: unknown;
	title = $state('');
	resource = $state<string | undefined>(undefined);
	/** The size and time of the file as last read or written. */
	stamp: string | undefined;
	readonly checksFile: DocumentInit['checksFile'];
	/** The save that is running, and the one that waits for it. */
	saving: Promise<void> | undefined;
	stamping: Promise<void> | undefined;
	#dirty = $state(false);
	#edits = 0;
	readonly #save: DocumentInit['save'];

	constructor(init: DocumentInit) {
		this.id = `doc-${nextDocumentId++}`;
		this.typeId = init.typeId;
		this.singletonKey = init.singletonKey;
		this.model = init.model;
		this.title = init.title;
		this.resource = init.resource;
		this.dirty = init.dirty ?? false;
		this.stamp = init.stamp;
		this.checksFile = init.checksFile;
		this.#save = init.save;
	}

	get dirty(): boolean {
		return this.#dirty;
	}
	set dirty(value: boolean) {
		if (value) this.#edits++;
		else {
			const own = comparable(this.model);
			own?.saved.mark(own.text);
		}
		this.#dirty = value;
	}

	/** Edits that were undone leave nothing to save. */
	settle(): void {
		const own = comparable(this.model);
		if (this.#dirty && own?.saved.matches(own.text)) this.#dirty = false;
	}

	get canSave(): boolean {
		return this.#save !== undefined;
	}

	async save(): Promise<void> {
		if (!this.#save) throw new Error(`"${this.title}" cannot be saved`);
		const edits = this.#edits;
		const text = comparable(this.model);
		await this.#save(this);
		// What was changed while the file was written is not in it.
		const own = (this.model as { dirty?: unknown } | undefined)?.dirty;
		if (edits === this.#edits) text?.saved.mark(text.text);
		this.#dirty = typeof own === 'boolean' ? own : edits !== this.#edits;
		this.settle();
	}
}

/**
 * Registry of open documents with reference counting by editor view. A
 * document is closed when its last view closes.
 */
export class DocumentService {
	#documents = new Map<string, EditorDocument>();
	#views = new Map<string, Set<string>>(); // documentId -> viewIds
	#tracker = new ChangeTracker();
	#onDidChangeContent = new Emitter<EditorDocument>();

	/**
	 * Fired when an editor reports a content change. Used for session
	 * persistence and, later, autosave. High-frequency: keep listeners cheap.
	 */
	readonly onDidChangeContent = this.#onDidChangeContent.event;

	/** Runs before a document is written over its file (set by the application). Never fails a save. */
	beforeSave: ((path: string) => Promise<void>) | undefined;
	/** Tells apart versions of a file (set by the application). */
	stampOf: ((path: string) => Promise<string | undefined>) | undefined;
	/** Asks whether to save over a file that something else changed (set by the application). */
	confirmOverwrite: ((document: EditorDocument) => Promise<boolean>) | undefined;

	constructor(private readonly events: EventBus) {}

	/** Editors call this after modifying their document model. */
	notifyContentChanged(document: EditorDocument): void {
		document.settle();
		this.#onDidChangeContent.fire(document);
	}

	open(init: DocumentInit): EditorDocument {
		if (init.singletonKey) {
			const existing = this.findBySingletonKey(init.singletonKey);
			if (existing) return existing;
		}
		const document = new EditorDocument(init);
		this.#documents.set(document.id, document);
		this.#views.set(document.id, new Set());
		// With unsaved changes from before, only the stamp kept with them says what they were made in.
		if (!document.dirty) void this.restamp(document);
		this.#tracker.notify();
		this.events.emit('document:opened', { documentId: document.id, typeId: document.typeId });
		return document;
	}

	get(id: string): EditorDocument | undefined {
		this.#tracker.track();
		return this.#documents.get(id);
	}

	all(): EditorDocument[] {
		this.#tracker.track();
		return [...this.#documents.values()];
	}

	findBySingletonKey(key: string): EditorDocument | undefined {
		for (const document of this.#documents.values()) if (document.singletonKey === key) return document;
		return undefined;
	}

	dirtyDocuments(): EditorDocument[] {
		return this.all().filter((d) => d.dirty);
	}

	attachView(documentId: string, viewId: string): void {
		this.#views.get(documentId)?.add(viewId);
	}

	viewCount(documentId: string): number {
		return this.#views.get(documentId)?.size ?? 0;
	}

	/** Detaches a view; closes the document if it was the last one. */
	detachView(documentId: string, viewId: string): void {
		const views = this.#views.get(documentId);
		if (!views) return;
		views.delete(viewId);
		if (views.size === 0) this.close(documentId);
	}

	close(documentId: string): void {
		const document = this.#documents.get(documentId);
		if (!document) return;
		this.#documents.delete(documentId);
		this.#views.delete(documentId);
		this.#tracker.notify();
		this.events.emit('document:closed', { documentId, typeId: document.typeId });
	}

	/** Notes the file as it is now as the one the document belongs to. */
	restamp(document: EditorDocument): Promise<void> {
		const path = document.resource;
		if (!path || !this.stampOf) return Promise.resolve();
		const stamping = this.stampOf(path)
			.catch(() => undefined)
			.then((stamp) => {
				if (document.stamping === stamping) document.stamp = stamp;
			});
		return (document.stamping = stamping);
	}

	/** Saves of one document go one after the other, so that an older text never lands last. */
	save(documentId: string): Promise<void> {
		const document = this.#documents.get(documentId);
		if (!document) return Promise.reject(new Error(`Document "${documentId}" is not open`));
		// One without a file is asking where to save: asking twice helps nobody.
		if (document.saving && !document.resource) return document.saving;
		const saving = (document.saving ?? Promise.resolve())
			.catch(() => undefined)
			.then(() => this.#save(document))
			.finally(() => {
				if (document.saving === saving) document.saving = undefined;
			});
		return (document.saving = saving);
	}

	async #save(document: EditorDocument): Promise<void> {
		const documentId = document.id;
		const path = document.resource;
		if (path && document.canSave) {
			const checks = typeof document.checksFile === 'function' ? document.checksFile() : document.checksFile;
			if (!checks && this.stampOf) {
				await document.stamping;
				const now = await this.stampOf(path).catch(() => undefined);
				if (now && document.stamp && now !== document.stamp && !((await this.confirmOverwrite?.(document)) ?? true)) throw new Error('Save cancelled');
			}
			await this.beforeSave?.(path);
		}
		await document.save();
		await this.restamp(document);
		this.events.emit('document:saved', { documentId, typeId: document.typeId });
	}
}

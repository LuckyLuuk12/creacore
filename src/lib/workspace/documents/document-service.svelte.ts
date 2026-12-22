import type { EventBus } from '#lib/core/events/event-bus.ts';
import { Emitter } from '#lib/core/events/emitter.ts';
import { ChangeTracker } from '#lib/core/events/reactive.ts';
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
}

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
	dirty = $state(false);
	readonly #save: DocumentInit['save'];

	constructor(init: DocumentInit) {
		this.id = `doc-${nextDocumentId++}`;
		this.typeId = init.typeId;
		this.singletonKey = init.singletonKey;
		this.model = init.model;
		this.title = init.title;
		this.resource = init.resource;
		this.dirty = init.dirty ?? false;
		this.#save = init.save;
	}

	get canSave(): boolean {
		return this.#save !== undefined;
	}

	async save(): Promise<void> {
		if (!this.#save) throw new Error(`"${this.title}" cannot be saved`);
		await this.#save(this);
		this.dirty = false;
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

	constructor(private readonly events: EventBus) {}

	/** Editors call this after modifying their document model. */
	notifyContentChanged(document: EditorDocument): void {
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

	async save(documentId: string): Promise<void> {
		const document = this.#documents.get(documentId);
		if (!document) throw new Error(`Document "${documentId}" is not open`);
		if (document.resource && document.canSave) await this.beforeSave?.(document.resource);
		await document.save();
		this.events.emit('document:saved', { documentId, typeId: document.typeId });
	}
}

import { Emitter } from '#lib/core/events/emitter.ts';
import type { Component } from 'svelte';
import { ChangeTracker } from '#lib/core/events/reactive.ts';
import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import type { ComponentLoader } from '../dockview/svelte-renderer.svelte';
import type { DocumentInit, EditorDocument } from '../documents/document-service.svelte';

/** Props every editor component receives. */
export interface EditorProps extends Record<string, unknown> {
	editor: EditorHandle;
}

/** One open editor view (tab) of a document. Several views may share a document. */
export interface EditorHandle {
	readonly viewId: string;
	readonly document: EditorDocument;
	/** True while this view is the visible tab of its group. */
	readonly visible: boolean;
	focus(): void;
	close(): Promise<boolean>;
}

/**
 * An editor type: how a kind of document is displayed and edited. The
 * document model itself is owned by the module; the workbench only sees the
 * generic EditorDocument wrapper.
 */
export interface EditorTypeDescriptor {
	typeId: string;
	/** Human-readable name of the type, e.g. `Text`, `2D Canvas`. */
	label: string;
	icon?: Component;
	component: ComponentLoader<EditorProps>;
	owner?: string;
	/**
	 * Files this editor opens. The editor resolver picks the editor for a
	 * file from these declarations and the `workbench.editorAssociations`
	 * setting.
	 */
	files?: EditorFileSupport;
	/** Whether a second view of the same document can be opened. */
	supportsDuplicate?: boolean;
	/** A placeholder tab (New Tab): the next editor opened over it takes its place. */
	replaceable?: boolean;
	/**
	 * Session persistence (restore after restart/crash). `save` returns
	 * JSON-serialisable state, `restore` turns it back into a document. Editor
	 * types without it are not restored.
	 */
	session?: {
		save(document: EditorDocument): unknown;
		restore(state: unknown): DocumentInit | undefined;
		/** Whether what `save` returns leaves out the unsaved changes, so that quitting has to ask first. */
		losesChanges?(document: EditorDocument): boolean;
	};
}

export interface EditorFileSupport {
	/** Lower-case extensions without the dot; `*` matches any file. */
	extensions: string[];
	/**
	 * - `default`: the preferred editor for these files.
	 * - `option`: only offered by "Open With".
	 * - `fallback`: used when no other editor matches.
	 */
	priority?: 'default' | 'option' | 'fallback';
	/** Files this editor opens besides those with one of its extensions. */
	matches?(path: string): boolean;
	/** Among editors of the same priority: below 0 comes before the others, above 0 after them. Between -1 and 1. */
	readonly order?: number;
	/** Of `extensions`: those this editor opens before other default editors. */
	first?: string[];
	/**
	 * The phone's simple mode (`simpleMode`): an `advanced` editor (pictures,
	 * video, models) is then only offered by "Open With", and a `viewer`
	 * opens these files by default instead.
	 */
	simpleMode?: 'advanced' | 'viewer';
	/** Creates the document for a file; returns undefined (after telling the user why) when it cannot. */
	open(path: string): Promise<DocumentInit | undefined>;
	/**
	 * Extensions that other kinds of file use too (`ts`: TypeScript and MPEG
	 * transport stream video). Files with these open in this editor by
	 * default only when `matches` recognises their content; otherwise the
	 * editor is an "Open With" option for them.
	 */
	shared?: {
		extensions: string[];
		matches(path: string): Promise<boolean>;
	};
}

export class EditorRegistry {
	#types = new Map<string, EditorTypeDescriptor>();
	#tracker = new ChangeTracker();
	#onDidUnregister = new Emitter<EditorTypeDescriptor>();

	/** Fired when an editor type goes away (e.g. its module was disabled). */
	readonly onDidUnregister = this.#onDidUnregister.event;

	register(descriptor: EditorTypeDescriptor): Disposable {
		if (this.#types.has(descriptor.typeId)) throw new Error(`Editor type "${descriptor.typeId}" is already registered`);
		this.#types.set(descriptor.typeId, descriptor);
		this.#tracker.notify();
		return toDisposable(() => {
			this.#types.delete(descriptor.typeId);
			this.#tracker.notify();
			this.#onDidUnregister.fire(descriptor);
		});
	}

	get(typeId: string): EditorTypeDescriptor | undefined {
		this.#tracker.track();
		return this.#types.get(typeId);
	}

	all(): EditorTypeDescriptor[] {
		this.#tracker.track();
		return [...this.#types.values()];
	}
}

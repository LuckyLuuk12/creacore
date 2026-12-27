import type { Application } from '#lib/app/application.svelte.ts';
import { isInsideArchive } from '#lib/app/archives.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { fileDocument } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { DocumentInit, EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { SavedText } from '#lib/workspace/documents/saved-text.ts';
import { matchGlob } from './glob';
import type { WebviewState } from './host/views.svelte';
import { CUSTOM_EDITOR } from './host/webview-type';
import type { ExtensionManifest } from './registry';
import { extensionHost } from './state.svelte';

export interface CustomEditorContribution {
	viewType: string;
	displayName?: string;
	selector: string[];
	/** `option`: only in "Open With". */
	priority: 'default' | 'option';
}

/** The editors for files a manifest declares. */
export function customEditorsOf(manifest: ExtensionManifest): CustomEditorContribution[] {
	const list = (manifest.contributes as { customEditors?: unknown } | undefined)?.customEditors;
	return (Array.isArray(list) ? (list as { viewType?: unknown; displayName?: unknown; selector?: unknown; priority?: unknown }[]) : []).flatMap((e) => {
		if (typeof e?.viewType !== 'string') return [];
		const selector = (Array.isArray(e.selector) ? (e.selector as { filenamePattern?: unknown }[]) : []).map((s) => s?.filenamePattern).filter((p): p is string => typeof p === 'string');
		return [{ viewType: e.viewType, displayName: typeof e.displayName === 'string' ? e.displayName : undefined, selector, priority: e.priority === 'option' ? 'option' : 'default' }];
	});
}

/** Whether one of an editor's patterns fits a file. A pattern can name a scheme first (`file:/folder/*.class`). */
export function fitsSelector(selector: readonly string[], path: string): boolean {
	return selector.some((pattern) => {
		const scheme = /^([\w*+.{},-]{2,}):(?=\/|\*)/.exec(pattern);
		if (!scheme) return matchGlob(pattern, path);
		return matchGlob(scheme[1]!, 'file') && matchGlob(pattern.slice(scheme[0].length), path.startsWith('/') ? path : `/${path}`);
	});
}

/** Extensions read files themselves: not what lies in an archive or on another device. */
export const reachable = (app: Application, path: string) => !isRemotePath(path) && !isInsideArchive(app, path);

/** The state of an object of the extension is not in `text`: only the extension knows whether it is saved. */
class OwnSavedText extends SavedText {
	constructor(private readonly own: () => boolean) {
		super();
	}
	override matches(text: string): boolean {
		return !this.own() && super.matches(text);
	}
}

export interface CustomEditorProblem {
	message: string;
	/** A folder that has to be trusted first. */
	trust?: string;
	/** Goes away by itself: when its extension runs again, or is installed. */
	until?: 'running' | 'installed';
}

/**
 * A file in an extension's editor. With `kind` text it is a text file like
 * any other, mirrored to the extension; otherwise the extension keeps it and
 * `text` stays empty and not `loaded`.
 */
export class CustomEditorModel extends TextFileModel {
	kind = $state<'text' | 'custom'>();
	page = $state<WebviewState>();
	problem = $state.raw<CustomEditorProblem>();
	opening = $state(false);
	/** For an extension's own document. */
	edited = $state(false);
	canUndo = $state(false);
	canRedo = $state(false);
	editable = false;
	/** The path the extension opened. */
	openedAs: string | undefined;
	/** Where the extension wrote the unsaved state, and whether that is the latest. */
	backup: string | undefined;
	backedUp = false;
	/** Writes a copy, for a document only the extension can write. */
	saveAs: ((path: string) => Promise<void>) | undefined;
	/** Counts changes. */
	edits = 0;
	override readonly saved: SavedText = new OwnSavedText(() => this.kind === 'custom');
	#undo: string[] = [];
	#redo: string[] = [];

	constructor(
		readonly viewType: string,
		text?: string
	) {
		super(text ?? '', text !== undefined);
	}

	get dirty(): boolean | undefined {
		return this.kind === 'custom' ? this.edited : undefined;
	}

	/** Notes the text before a change, to go back to. */
	remember(): void {
		if (this.#undo.at(-1) === this.text) return;
		this.#undo.push(this.text);
		if (this.#undo.length > 200) this.#undo.shift();
		this.#redo = [];
	}

	/** Goes one change back or forth in the text. False when there is none. */
	step(back: boolean): boolean {
		const [from, to] = back ? [this.#undo, this.#redo] : [this.#redo, this.#undo];
		let text = from.pop();
		while (text === this.text) text = from.pop();
		if (text === undefined) return false;
		to.push(this.text);
		this.text = text;
		return true;
	}
}

interface CustomState {
	viewType: string;
	path: string;
	title?: string;
	kind?: 'text' | 'custom';
	dirty?: boolean;
	text?: string;
	stamp?: string;
	backup?: string;
}

/** A file as a document for an extension's editor. The extension starts when its tab shows. */
export function customDocument(app: Application, state: CustomState): DocumentInit {
	const { viewType, path } = state;
	const model = new CustomEditorModel(viewType, state.dirty && state.kind === 'text' ? state.text : undefined);
	model.kind = state.kind;
	model.backup = state.backup;
	// Without its backup there is nothing left of the changes.
	model.edited = state.kind === 'custom' && !!state.dirty && !!state.backup;
	model.backedUp = model.edited;
	const base = fileDocument(app, path, model, state.title ?? basename(path), model.edited || (state.kind === 'text' && !!state.dirty && state.text !== undefined), CUSTOM_EDITOR);
	return {
		...base,
		singletonKey: `${CUSTOM_EDITOR}:${viewType}:${path}`,
		stamp: state.stamp,
		save: async (document) => {
			if (model.kind === 'text') return base.save!(document);
			if (!extensionHost.current || !model.page) throw new Error('Its extension is not running');
			await extensionHost.current.saveCustom(document);
		}
	};
}

export const customSession = (app: Application) => ({
	save: (document: EditorDocument): CustomState => {
		const model = document.model as CustomEditorModel;
		const text = model.kind === 'text' && document.dirty;
		return {
			viewType: model.viewType,
			path: document.resource!,
			title: document.title,
			kind: model.kind,
			dirty: document.dirty,
			text: text ? model.text : undefined,
			stamp: document.dirty ? document.stamp : undefined,
			backup: document.dirty ? model.backup : undefined
		};
	},
	restore: (state: unknown): DocumentInit | undefined => {
		const s = state as CustomState | undefined;
		return typeof s?.viewType === 'string' && typeof s.path === 'string' ? customDocument(app, s) : undefined;
	},
	losesChanges: (document: EditorDocument) => {
		const model = document.model as CustomEditorModel;
		return model.kind === 'custom' && model.edited && !model.backedUp;
	}
});

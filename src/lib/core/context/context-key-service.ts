import { Emitter } from '../events/emitter';
import { ChangeTracker } from '../events/reactive';
import { toDisposable, type Disposable } from '../lifecycle/disposable';
import type { ContextReader } from './when';

/**
 * Well-known context keys maintained by the core. Modules may set their own
 * keys; by convention they are prefixed with the module id (`graphics.tool`).
 */
export const ContextKeys = {
	inputFocus: 'inputFocus',
	paletteOpen: 'paletteOpen',
	dialogOpen: 'dialogOpen',
	editorFocus: 'editorFocus',
	activeEditor: 'activeEditor',
	activeEditorType: 'activeEditorType',
	activeEditorDirty: 'activeEditorDirty',
	/** True when the active document is backed by a file path. */
	activeEditorHasPath: 'activeEditorHasPath',
	/** Lower-case extension of the active editor's file, without the dot. */
	activeEditorExt: 'activeEditorExt',
	activePanel: 'activePanel',
	workspace: 'workspace',
	isMac: 'isMac',
	isWindows: 'isWindows',
	isTauri: 'isTauri',
	/** A phone or tablet (Android, iOS). */
	isMobile: 'isMobile',
	/** The developer tools are available: the setting `developer.mode`, and always in debug builds. */
	developerMode: 'developerMode',
	/**
	 * The phone's simple mode: a file explorer and viewer, with the editing
	 * tools for pictures, video and models hidden until the user turns them
	 * on (`workbench.phoneEditing`). Never true on computers.
	 */
	simpleMode: 'simpleMode'
} as const;

/**
 * Flat key/value store describing the current UI state. Used to evaluate
 * when-expressions of commands, keybindings and menus.
 */
export class ContextKeyService implements ContextReader {
	#values = new Map<string, unknown>();
	#onDidChange = new Emitter<readonly string[]>();
	#tracker = new ChangeTracker();

	readonly onDidChange = this.#onDidChange.event;

	get(key: string): unknown {
		this.#tracker.track();
		return this.#values.get(key);
	}

	set(key: string, value: unknown): void {
		if (this.#values.get(key) === value) return;
		if (value === undefined) this.#values.delete(key);
		else this.#values.set(key, value);
		this.#tracker.notify();
		this.#onDidChange.fire([key]);
	}

	/** Sets a key for the lifetime of the returned disposable. */
	bind(key: string, value: unknown): Disposable {
		this.set(key, value);
		return toDisposable(() => {
			if (this.#values.get(key) === value) this.set(key, undefined);
		});
	}

	snapshot(): Record<string, unknown> {
		return Object.fromEntries(this.#values);
	}
}

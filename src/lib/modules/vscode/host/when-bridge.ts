/**
 * VS Code conditions ("when" clauses) in CreaCore. Extensions set their own
 * keys and use names CreaCore does not have (`resourceLangId`, `viewItem`,
 * ...), so each condition is worked out here and shows up in the app as one
 * key of its own that is true or false.
 */
import type { Application } from '#lib/app/application.svelte.ts';
import { compileWhen, type ContextReader, type WhenEvaluator } from '#lib/core/context/when.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { CUSTOM_EDITOR } from './webview-type';

const PREFIX = 'vscode.when.';

export interface WhenSource {
	languageOf(path: string): string;
	/** A setting by its VS Code key, for `config.` conditions. */
	setting(key: string): unknown;
}

/** Which file a condition is about: the open editor's, or the one clicked in the explorer. */
export type Subject = 'editor' | 'explorer';

export class WhenBridge implements Disposable {
	#own = new Map<string, unknown>();
	#keys = new Map<string, { evaluate: WhenEvaluator; subject: Subject; uses: number }>();
	#ids = new Map<string, string>();
	#count = 0;
	#scheduled = false;
	#listener: Disposable;

	constructor(
		private readonly app: Application,
		private readonly source: WhenSource,
		/** Called after conditions changed that are not app keys (views read them directly). */
		private readonly changed: () => void = () => undefined
	) {
		this.#listener = app.context.onDidChange((keys) => {
			if (keys.some((k) => !k.startsWith(PREFIX))) this.update();
		});
	}

	/** `setContext` of an extension. */
	set(key: string, value: unknown): void {
		if (value === undefined || value === null) this.#own.delete(key);
		else this.#own.set(key, value);
		this.update();
	}

	/** Works the conditions out again, once per burst of changes. */
	update(): void {
		if (this.#scheduled) return;
		this.#scheduled = true;
		queueMicrotask(() => {
			this.#scheduled = false;
			for (const [id, c] of this.#keys) this.app.context.set(id, this.#holds(c.evaluate, this.#reader(c.subject)));
			this.changed();
		});
	}

	/** The app key that follows a condition; one that cannot be read never holds. */
	key(when: string, subject: Subject = 'editor'): { key: string; dispose(): void } {
		const name = `${subject}:${when}`;
		let id = this.#ids.get(name);
		if (!id) {
			id = `${PREFIX}${++this.#count}`;
			this.#ids.set(name, id);
			this.#keys.set(id, { evaluate: this.#compile(when), subject, uses: 0 });
			this.app.context.set(id, this.#holds(this.#keys.get(id)!.evaluate, this.#reader(subject)));
		}
		const entry = this.#keys.get(id)!;
		entry.uses++;
		const key = id;
		return {
			key,
			dispose: () => {
				if (--entry.uses) return;
				this.#keys.delete(key);
				this.#ids.delete(name);
				this.app.context.set(key, undefined);
			}
		};
	}

	/** Whether a condition holds now, with keys only its place knows (`view`, `viewItem`). */
	holds(when: string | undefined, extra: Record<string, unknown> = {}): boolean {
		if (!when) return true;
		const base = this.#reader('editor');
		return this.#holds(this.#compile(when), { get: (key) => (key in extra ? extra[key] : base.get(key)) });
	}

	#compile(when: string): WhenEvaluator {
		try {
			return compileWhen(when);
		} catch (error) {
			this.app.log.info(`A VS Code condition was not understood: ${String((error as Error).message)}`);
			return () => false;
		}
	}

	#holds(evaluate: WhenEvaluator, reader: ContextReader): boolean {
		try {
			return evaluate(reader);
		} catch {
			return false;
		}
	}

	#reader(subject: Subject): ContextReader {
		return { get: (key) => (this.#own.has(key) ? this.#own.get(key) : this.#builtin(key, subject)) };
	}

	#builtin(key: string, subject: Subject): unknown {
		const { app } = this;
		const active = app.editorArea.activeDocument;
		const path = subject === 'explorer' ? (app.context.get('explorerPath') as string | undefined) : active?.resource;
		const name = path?.split(/[\\/]/).pop() ?? '';
		const text = String(app.context.get('activeEditorType') ?? '').startsWith('text');
		if (key.startsWith('config.')) return this.source.setting(key.slice('config.'.length));
		switch (key) {
			case 'resource':
			case 'resourcePath':
				return path;
			case 'resourceScheme':
				return path ? 'file' : active ? 'untitled' : undefined;
			case 'resourceFilename':
				return name;
			case 'resourceExtname':
				return name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
			case 'resourceDirname':
				return path?.slice(0, -name.length - 1);
			case 'activeCustomEditorId':
				return active?.typeId === CUSTOM_EDITOR ? (active.model as { viewType: string }).viewType : '';
			case 'resourceSet':
			case 'isFileSystemResource':
				return !!path;
			case 'resourceLangId':
			case 'editorLangId':
				return path ? this.source.languageOf(path) : undefined;
			case 'explorerResourceIsFolder':
				return !!app.context.get('explorerIsFolder');
			case 'explorerResourceIsRoot':
				return subject === 'explorer' && !app.context.get('explorerItem');
			case 'editorIsOpen':
				return !!active;
			case 'editorTextFocus':
			case 'editorFocus':
			case 'textInputFocus':
			case 'editorHasCodeActionsProvider':
			case 'editorHasDocumentFormattingProvider':
				return !!active && text;
			case 'editorHasSelection': {
				const chosen = app.context.get('editorHasSelection');
				return !!chosen;
			}
			case 'workspaceFolderCount':
			case 'workbenchState':
				return key === 'workbenchState' ? (app.project.root ? 'folder' : 'empty') : app.project.root ? 1 : 0;
			case 'isLinux':
				return !app.context.get('isWindows') && !app.context.get('isMac');
			case 'isWorkspaceTrusted':
			case 'virtualWorkspace':
				return key === 'isWorkspaceTrusted';
			case 'isWeb':
				return false;
			case 'inDebugMode':
				return false;
		}
		return app.context.get(key);
	}

	dispose(): void {
		this.#listener.dispose();
		for (const id of this.#keys.keys()) this.app.context.set(id, undefined);
		this.#keys.clear();
	}
}

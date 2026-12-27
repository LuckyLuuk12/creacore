/**
 * Editors extensions draw for kinds of files (`registerCustomEditorProvider`).
 * Two kinds: one shows a text document the app holds, the other keeps the
 * file in an object of its own and undoes, saves and backs it up itself.
 */
import { CancellationTokenSource, Disposable, Uri } from './types';

export interface CustomEditorBridge {
	notify(method: string, ...args: unknown[]): void;
	log(extension: string, message: string): void;
	/** The document the app mirrors here for a path. */
	textDocument(path: string): unknown;
	/** A new place for a backup; undefined where there is no storage. */
	backupPlace(extension: string): Promise<string | undefined>;
	/** A tab the app has already opened, and what to run when it goes. */
	panel(id: string, folder: string, viewType: string, title: string, closed: () => void): { dispose(): void };
}

interface ChangeEvent {
	document: unknown;
	label?: string;
	undo?(): unknown;
	redo?(): unknown;
}

interface Provider {
	resolveCustomTextEditor?(document: unknown, panel: unknown, token: unknown): unknown;
	openCustomDocument?(uri: Uri, context: { backupId?: string; untitledDocumentData?: undefined }, token: unknown): unknown;
	resolveCustomEditor?(document: unknown, panel: unknown, token: unknown): unknown;
	onDidChangeCustomDocument?: (listener: (e: ChangeEvent) => void) => { dispose(): unknown };
	saveCustomDocument?(document: unknown, token: unknown): unknown;
	saveCustomDocumentAs?(document: unknown, destination: Uri, token: unknown): unknown;
	backupCustomDocument?(document: unknown, context: { destination: Uri }, token: unknown): Promise<{ id: string; delete(): unknown }>;
}

interface Entry {
	extension: string;
	folder: string;
	provider: Provider;
	subscription?: { dispose(): unknown };
}

interface Open {
	entry: Entry;
	document: { dispose?(): unknown };
	edits: ChangeEvent[];
	/** How many of the edits are applied, and how many were when it was saved (-1: that state is gone). */
	at: number;
	saved: number;
	/** Changed in a way that cannot be undone. */
	changed: boolean;
	backup?: { id: string; delete(): unknown };
}

const token = () => new CancellationTokenSource().token;
const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

export function createCustomEditors(b: CustomEditorBridge) {
	const providers = new Map<string, Entry>();
	const documents = new Map<string, Open>();

	const isDirty = (d: Open) => d.changed || d.at !== d.saved;
	const tell = (id: string, d: Open) => b.notify('custom.state', id, { dirty: isDirty(d), undo: d.at > 0, redo: d.at < d.edits.length });

	function register(extension: string, folder: string, viewType: string, provider: Provider): Disposable {
		const entry: Entry = { extension, folder, provider };
		entry.subscription = provider.onDidChangeCustomDocument?.((event) => {
			for (const [id, d] of documents) {
				if (d.document !== event.document) continue;
				if (typeof event.undo === 'function') {
					if (d.saved > d.at) d.saved = -1;
					d.edits.splice(d.at, Infinity, event);
					d.at++;
				} else d.changed = true;
				tell(id, d);
			}
		});
		providers.set(viewType, entry);
		return new Disposable(() => {
			entry.subscription?.dispose();
			if (providers.get(viewType) === entry) providers.delete(viewType);
		});
	}

	async function open(viewType: string, id: string, path: string, backupId: string | undefined): Promise<void> {
		const entry = providers.get(viewType);
		if (!entry) throw new Error(`Its extension does not offer "${viewType}"`);
		const { provider } = entry;
		if (!provider.openCustomDocument) {
			const document = b.textDocument(path);
			if (!document) throw new Error('The text of the file is not there');
			await provider.resolveCustomTextEditor!(document, b.panel(id, entry.folder, viewType, nameOf(path), () => undefined), token());
			return;
		}
		let closed = false;
		const panel = b.panel(id, entry.folder, viewType, nameOf(path), () => {
			closed = true;
			documents.get(id)?.document.dispose?.();
			documents.delete(id);
		});
		const document = (await provider.openCustomDocument(Uri.file(path), { backupId, untitledDocumentData: undefined }, token())) as Open['document'];
		if (closed) {
			document?.dispose?.();
			return;
		}
		documents.set(id, { entry, document, edits: [], at: 0, saved: backupId ? -1 : 0, changed: false });
		await provider.resolveCustomEditor!(document, panel, token());
	}

	async function forgetBackup(d: Open) {
		const { backup } = d;
		d.backup = undefined;
		await Promise.resolve(backup?.delete()).catch(() => undefined);
	}

	async function answer(name: string, args: unknown[]): Promise<unknown> {
		const [first, second, third, fourth] = args.map((a) => (a === null || a === undefined ? undefined : String(a)));
		if (name === 'custom.kind') {
			const provider = providers.get(first!)?.provider;
			return provider ? { kind: provider.openCustomDocument ? 'custom' : 'text', editable: typeof provider.saveCustomDocument === 'function' } : null;
		}
		if (name === 'custom.open') return open(first!, second!, third!, fourth);
		const d = documents.get(first!);
		if (!d) throw new Error('The editor of the extension is closed');
		const { provider } = d.entry;
		switch (name) {
			case 'custom.undo':
				if (d.at > 0) await d.edits[--d.at]!.undo!();
				break;
			case 'custom.redo':
				if (d.at < d.edits.length) await d.edits[d.at++]!.redo?.();
				break;
			case 'custom.save': {
				// What is changed while it writes is not in the file.
				const { at } = d;
				const before = d.changed;
				d.changed = false;
				try {
					if (second) {
						if (!provider.saveCustomDocumentAs) throw new Error('It cannot save under another name');
						await provider.saveCustomDocumentAs(d.document, Uri.file(second), token());
					} else await provider.saveCustomDocument?.(d.document, token());
				} catch (error) {
					d.changed = before || d.changed;
					throw error;
				}
				if (args[2] === true) {
					// A copy: this one still has its changes.
					d.changed = before || d.changed;
					return isDirty(d);
				}
				d.saved = at;
				await forgetBackup(d);
				break;
			}
			case 'custom.backup': {
				const destination = provider.backupCustomDocument && (await b.backupPlace(d.entry.extension));
				if (!destination) return null;
				const old = d.backup;
				d.backup = await provider.backupCustomDocument!(d.document, { destination: Uri.file(destination) }, token());
				if (old && old.id !== d.backup.id) await Promise.resolve(old.delete()).catch(() => undefined);
				return d.backup.id;
			}
			default:
				return undefined;
		}
		tell(first!, d);
		return isDirty(d);
	}

	return { register, answer };
}

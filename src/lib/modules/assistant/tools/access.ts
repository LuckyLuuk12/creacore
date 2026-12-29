import type { Application } from '#lib/app/application.svelte.ts';
import { insideFolder } from '#lib/app/inside-folder.ts';
import { createPath, readText, statPath, writeText } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { dirname, samePath } from '#lib/core/paths/paths.ts';
import { t } from '#lib/i18n/index.ts';
import { nameMatcher } from '#lib/modules/automations/automation.ts';
import { canRun } from '#lib/modules/live-share/protocol.ts';
import { applyCodeEdits } from '#lib/modules/text-files/code/commands.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { likeBefore, smallestEdit } from './texts';
import type { Context } from './tool';

const MOST_FILE = 20 * 1024 * 1024;

/**
 * The files an AI may use: those in the open folder that are not hidden and
 * not on the list of secret files. Everything it does with files goes
 * through here, and every change through `Context.approve`.
 */
export class Access {
	readonly root: string;
	readonly #secret: (name: string) => boolean;

	constructor(private readonly context: Pick<Context, 'app' | 'approve'>) {
		const { app } = context;
		const { root } = app.project;
		if (!root) throw new Error('No folder is open. Ask the person to open one.');
		if (isRemotePath(root)) throw new Error('This folder is on a device of somebody else, or on another device. It cannot be used here.');
		this.root = root;
		this.#secret = secretNames(app);
	}

	/** Whether a path (from the folder, with slashes) may be seen. */
	allowed(path: string): boolean {
		return !path.split('/').some((part) => part.startsWith('.') || this.#secret(part));
	}

	/** The whole path of what a model wrote. */
	async path(path: string): Promise<string> {
		// The whole path is fine too when it is in the folder.
		const given = this.#own(path.trim());
		const full = await insideFolder(this.root, given);
		if (!this.allowed(given)) throw new Error(`"${given}" can hold passwords or keys, so it cannot be used.`);
		return full;
	}

	#own(path: string): string {
		const slashes = path.replace(/\\/g, '/');
		const root = this.root.replace(/\\/g, '/').replace(/\/+$/, '');
		if (slashes.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return slashes.slice(root.length + 1).replace(/\/+$/, '');
		return slashes.replace(/^\.\//, '').replace(/\/+$/, '');
	}

	/** A folder; empty or "." for the open one. */
	folder(path: string | undefined): Promise<string> {
		return !path || ['.', './', '/'].includes(path.trim()) ? Promise.resolve(this.root) : this.path(path);
	}

	relative(full: string): string {
		return this.context.app.project.relative(full).replace(/\\/g, '/');
	}

	#open(full: string): EditorDocument | undefined {
		return this.context.app.documents.all().find((d) => d.resource && samePath(d.resource, full));
	}

	/** The text as it is now, with changes in an editor that are not saved. Undefined: there is no such file. */
	async text(full: string): Promise<string | undefined> {
		const open = this.#open(full);
		const model = open?.model as { text?: unknown; loaded?: boolean; flush?: () => void } | undefined;
		if (typeof model?.text === 'string' && model.loaded !== false) {
			model.flush?.();
			return model.text as string;
		}
		if (open?.dirty) throw new Error('This file is open in an editor with changes that are not saved. Ask the person to save it first.');
		const entry = await statPath(full).catch(() => null);
		if (!entry) return undefined;
		if (entry.isDir) throw new Error('This is a folder.');
		if (entry.size > MOST_FILE) throw new Error('This file is too large.');
		try {
			return await readText(full);
		} catch {
			throw new Error('This file is not a text.');
		}
	}

	async needText(full: string): Promise<string> {
		const text = await this.text(full);
		if (text === undefined) throw new Error('There is no such file.');
		return text;
	}

	/**
	 * Asks, and then changes a text or makes the file. `lines` tells the
	 * change in words where a comparison of the text says little.
	 */
	async write(full: string, before: string | undefined, text: string, lines?: string[]): Promise<string> {
		const { app, approve } = this.context;
		const path = this.relative(full);
		const after = before === undefined ? text : likeBefore(before, text);
		if (before === after) return `${path} is already like this.`;
		if (before === undefined && (await statPath(full).catch(() => null))) throw new Error('There is something with this name already.');
		await approve({
			proposal: lines ? { kind: 'change', title: before === undefined ? t('Make {0}', path) : t('Change {0}', path), path, lines } : { kind: 'text', path, before, after },
			always: canRun(path)
		});
		// The person took their time, so everything is looked at again.
		this.#still();
		await insideFolder(this.root, path);
		if ((await this.text(full)) !== before) throw new Error(`${path} was changed in the meantime. Read it again.`);

		const open = this.#open(full);
		if (open && before !== undefined && typeof (open.model as { text?: unknown }).text === 'string') {
			if ((open.model as { readOnly?: boolean }).readOnly) throw new Error('This file cannot be changed.');
			const wasDirty = open.dirty;
			const edit = smallestEdit(before, after)!;
			if (!(await applyCodeEdits(app, [{ path: full, ...edit }]))) throw new Error('The editor did not take the change.');
			// Its own changes stay the person's to save.
			if (wasDirty) return `Changed ${path} in the editor. It has other changes that are not saved, so the person has to save it.`;
			await app.documents.save(open.id);
			return `Changed ${path}.`;
		}
		if (before === undefined) await makeFolders(app, dirname(full));
		else await app.files.beforeWrite(full, 'replace');
		await writeText(full, after);
		app.project.notifyChanged([dirname(full)]);
		if (open) await app.documents.restamp(open);
		return `${before === undefined ? 'Made' : 'Changed'} ${path}.`;
	}

	/** Throws when another folder was opened since. */
	#still(): void {
		if (this.context.app.project.root !== this.root) throw new Error('The person opened another folder.');
	}

	/** Asks for something else than writing a text, and makes sure that the folder is still the same. */
	async ask(title: string, path: string | undefined, lines: string[], always = false): Promise<void> {
		await this.context.approve({ proposal: { kind: 'change', title, path, lines }, always });
		this.#still();
	}
}

/** Names that are on the list of secret files. An empty list means none. */
export function secretNames(app: Application): (name: string) => boolean {
	const list = app.settings.get('assistant.hidden').trim();
	return list ? nameMatcher(list) : () => false;
}

/** Makes a folder and those above it. */
export async function makeFolders(app: Application, path: string): Promise<void> {
	if (await statPath(path).catch(() => null)) return;
	if (dirname(path) !== path) await makeFolders(app, dirname(path));
	await createPath(path, true);
	app.project.notifyChanged([dirname(path)]);
}

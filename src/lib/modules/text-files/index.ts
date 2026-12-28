import FileText from '@lucide/svelte/icons/file-text';
import FolderOpen from '@lucide/svelte/icons/folder-open';
import FilePlus from '@lucide/svelte/icons/file-plus-2';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ContextKeys } from '#lib/core/context/context-key-service.ts';
import { basename, pickOpenPath, pickSavePath, revealInFileManager } from '#lib/app/native.ts';
import { freePath, nativeErrorMessage, readHead, readText as readTextFileAt, writeText as writeTextFileAt } from '#lib/app/native-project.ts';
import { dirname, extname, samePath } from '#lib/core/paths/paths.ts';
import { isReadOnlyPath } from '#lib/app/archives.ts';
import { isLivePath, isRemotePath } from '#lib/app/remote-fs.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { openFile as openInEditor } from '#lib/app/editor-resolver.ts';
import type { DocumentInit, EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { TextFileModel } from './model.svelte';
import { registerEditorCommands } from './code/commands';

export const TEXT_FILE_TYPE = 'text.file';
/**
 * Editors that embed this module's code editor (the Markdown and HTML
 * editors' Source view): the code commands (go to line, find, ...) work in
 * them too.
 */
export const CODE_EDITOR_TYPES = [TEXT_FILE_TYPE, 'markdown.editor', 'markdown.html'];

const FILTERS = [
	{ name: 'Text', extensions: ['txt', 'md', 'json', 'yaml', 'yml', 'toml', 'csv', 'log', 'ts', 'js', 'css', 'html', 'rs', 'py'] },
	{ name: 'All Files', extensions: ['*'] }
];

/**
 * Plain text files: open, edit, save. A small, real editor so that
 * documents can have a location on disk (used by tab tooltips, "Reveal in
 * File Explorer" and the terminal's working folder).
 */
export const textFilesModule: ModuleDefinition = {
	id: 'text-files',
	name: 'Code and Text Editor',
	category: 'Editors',
	description: 'Edit code and text files with syntax highlighting, folding, search, go to line, symbol and definition.',

	register(ctx) {
		const { app, subscriptions: subs } = ctx;
		subs.add(
			app.editors.register({
				typeId: TEXT_FILE_TYPE,
				label: 'Code',
				icon: FileText,
				owner: ctx.id,
				supportsDuplicate: true,
				component: () => import('./TextFileEditor.svelte'),
				files: { extensions: ['*'], priority: 'fallback', open: (path) => textDocument(app, path) },
				session: textSession(app, TEXT_FILE_TYPE)
			})
		);

		const commands = [
			{ id: 'file.open', title: 'Open File…', icon: FolderOpen, handler: () => openFile(app) },
			{ id: 'file.newTextFile', title: 'New Text File', icon: FilePlus, handler: () => newTextFile(app) },
			{
				id: 'file.saveAs',
				title: 'Save As…',
				keybinding: 'Mod+Shift+S',
				when: ContextKeys.activeEditor,
				handler: (viewId?: unknown) => saveAs(app, documentFor(app, viewId))
			},
			{
				id: 'file.revealInFileManager',
				title: 'Reveal in File Explorer',
				when: ContextKeys.isTauri,
				enablement: ContextKeys.activeEditorHasPath,
				handler: async (viewId?: unknown) => {
					const path = documentFor(app, viewId)?.resource;
					if (path) await revealInFileManager(path);
				}
			},
			{
				id: 'file.copyPath',
				title: 'Copy Path',
				enablement: ContextKeys.activeEditorHasPath,
				handler: async (viewId?: unknown) => {
					const path = documentFor(app, viewId)?.resource;
					if (!path) return;
					await navigator.clipboard.writeText(path);
					app.notifications.info('Path copied', path);
				}
			}
		];
		for (const c of commands) subs.add(app.commands.register({ ...c, category: 'File', owner: ctx.id }));
		subs.add(registerEditorCommands(ctx, CODE_EDITOR_TYPES));
		subs.add(app.project.onDidChangeFiles((folders) => void reloadChanged(app, (path) => folders.some((f) => samePath(f, dirname(path))))));
		// Not watched: files outside the open folder, on another device, and in a browser.
		const onfocus = () => void reloadChanged(app, (path) => !isTauri() || isRemotePath(path) || !app.project.contains(path));
		window.addEventListener('focus', onfocus);
		subs.add({ dispose: () => window.removeEventListener('focus', onfocus) });
		subs.add(
			app.menus.registerItems([
				{ menu: 'file/new', command: 'file.newTextFile', title: 'Text File', group: '3_types', order: 0 },
				{ menu: 'file', command: 'file.saveAs', group: '3_save', order: 2 },
				{ menu: 'file', command: 'file.revealInFileManager', group: '3_save', order: 3 },
				{ menu: 'editor/tab/context', command: 'file.copyPath', group: '4_path', order: 1 },
				{ menu: 'editor/tab/context', command: 'file.revealInFileManager', group: '4_path', order: 2 }
			])
		);
	}
};

/** Shows what something else wrote to open files. One with unsaved changes stays as it is; saving it asks. */
async function reloadChanged(app: Application, which: (path: string) => boolean): Promise<void> {
	for (const document of app.documents.all()) {
		const { model, resource: path } = document;
		const busy = () => document.dirty || !!document.saving || document.resource !== path;
		// Guests of Live Share get changes as they are made.
		if (!(model instanceof TextFileModel) || !path || !model.loaded || model.live?.save || busy() || !which(path)) continue;
		await document.stamping;
		const stamp = await app.documents.stampOf?.(path).catch(() => undefined);
		if (!stamp || stamp === document.stamp) continue;
		const text = await readTextFileAt(path).catch(() => undefined);
		if (text === undefined || busy()) continue;
		document.stamp = stamp;
		if (text === model.text) continue;
		model.text = text;
		model.saved.mark(text);
		app.documents.notifyContentChanged(document);
	}
}

function documentFor(app: Application, viewId: unknown): EditorDocument | undefined {
	return typeof viewId === 'string' ? app.editorArea.documentOfView(viewId) : app.editorArea.activeDocument;
}

/**
 * Session state of a text document: unsaved text is kept so nothing is
 * lost; clean files are re-read. Shared with editors that embed the code
 * editor.
 */
export function textSession(app: Application, typeId: string) {
	return {
		save: (document: EditorDocument) => ((document.model as TextFileModel).flush?.(), {
			path: document.resource,
			title: document.title,
			dirty: document.dirty,
			text: document.dirty || !document.resource ? (document.model as TextFileModel).text : undefined,
			stamp: document.dirty ? document.stamp : undefined
		}),
		restore: (state: unknown) => {
			const s = state as { path?: unknown; title?: unknown; dirty?: unknown; text?: unknown; stamp?: unknown };
			const path = typeof s?.path === 'string' ? s.path : undefined;
			if (path ? isLivePath(path) : typeof s?.text !== 'string') return undefined;
			const model = new TextFileModel(typeof s.text === 'string' ? s.text : '', typeof s.text === 'string');
			if (path && typeof s.text !== 'string') {
				readTextFileAt(path)
					.then((text) => {
						model.text = text;
						model.saved.mark(text);
						model.loaded = true;
					})
					// Stays locked: typing and saving would put an empty text in place of what could not be read.
					.catch((error) => app.reportError(error, `Could not read "${path}"`));
			}
			// The edits of the last session can be undone too: what they started from is in the file.
			else if (path && s.dirty === true) readTextFileAt(path).then((text) => model.saved.mark(text)).catch(() => undefined);
			return { ...fileDocument(app, path, model, typeof s.title === 'string' ? s.title : undefined, s.dirty === true, typeId), stamp: typeof s.stamp === 'string' ? s.stamp : undefined };
		}
	};
}

export function fileDocument(app: Application, path: string | undefined, model: TextFileModel, title?: string, dirty = false, typeId = TEXT_FILE_TYPE): DocumentInit {
	// A renamed document keeps its original key, so look it up by its current path.
	const existing = path ? app.documents.all().find((d) => d.typeId === typeId && d.resource && samePath(d.resource, path)) : undefined;
	const prefix = typeId === TEXT_FILE_TYPE ? 'file' : typeId;
	return {
		typeId,
		title: title ?? (path ? basename(path) : 'Untitled'),
		resource: path,
		singletonKey: existing?.singletonKey ?? (path ? `${prefix}:${path}` : undefined),
		model,
		dirty,
		checksFile: () => !!model.live?.save,
		save: async (document) => {
			if (!document.resource) {
				const saved = await saveAs(app, document);
				if (!saved) throw new Error('Save cancelled');
				return;
			}
			if (!model.loaded) throw new Error('The file has not been read, so there is nothing to save');
			if (model.readOnly) throw new Error('This file cannot be changed');
			model.flush?.();
			if (model.live?.save) return model.live.save();
			const { text } = model;
			await writeTextFileAt(document.resource, text);
			model.saved.mark(text);
		}
	};
}

/** Shows the active text file in another editor for text. Its unsaved changes go along. */
export async function showAs(app: Application, typeId: string): Promise<void> {
	const viewId = app.editorArea.activeViewId;
	const document = app.editorArea.activeDocument;
	if (!viewId || !document || !(document.model instanceof TextFileModel) || document.typeId === typeId) return;
	const { model, resource, title, dirty, stamp } = document;
	const open = resource ? app.documents.all().find((d) => d.typeId === typeId && d.resource && samePath(d.resource, resource)) : undefined;
	if (open) return void app.editorArea.openDocument(open);
	model.flush?.();
	app.editorArea.open({ ...fileDocument(app, resource, model, title, dirty, typeId), stamp });
	// They live on in the other document.
	for (const view of app.editorArea.viewsOfDocument(document.id)) await app.editorArea.closeView(view, { force: true });
}

/** New empty text file: in the root of the open folder, otherwise untitled until saved. */
async function newTextFile(app: Application): Promise<void> {
	const root = app.project.root;
	if (!root) {
		app.editorArea.open(fileDocument(app, undefined, new TextFileModel('')));
		return;
	}
	const path = await freePath(root, 'Untitled.txt');
	await app.files.create(path, false);
	await app.run('file.openPath', path);
}

/** Opens a file from the device (the web version opens a copy in browser storage). */
async function openFile(app: Application): Promise<void> {
	const path = await pickOpenPath({ title: 'Open File', filters: FILTERS });
	if (path) await openInEditor(app, path);
}

/** A file the text editor cannot open, in a view that reads it in parts. */
async function otherView(app: Application, path: string): Promise<DocumentInit | undefined> {
	const head = await readHead(path, 8192).catch(() => undefined);
	if (!head) return undefined;
	const utf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
	const text = utf16 || !head.some((b) => b === 0 || b === 0xff);
	return ((text && app.editors.get('log.viewer')) || app.editors.get('hex.editor'))?.files?.open(path);
}

/** Reads a file into a text document; tells the user when it is not text. */
export async function textDocument(app: Application, path: string, typeId = TEXT_FILE_TYPE): Promise<DocumentInit | undefined> {
	let text: string;
	try {
		text = await readTextFileAt(path);
	} catch (error) {
		// Not for the text editor: large text goes to the log view, other data to the hex view.
		const other = typeId === TEXT_FILE_TYPE ? await otherView(app, path) : undefined;
		if (other) return other;
		app.notifications.warn(`Cannot open "${basename(path)}" as text`, `${nativeErrorMessage(error)}. It may be a binary file; "Open With…" lists other editors.`);
		return undefined;
	}
	return fileDocument(app, path, new TextFileModel(text, true, isReadOnlyPath(app, path)), undefined, false, typeId);
}

/** Saves a document's text under a new path. Returns false when cancelled. */
async function saveAs(app: Application, document: EditorDocument | undefined): Promise<boolean> {
	if (!document) return false;
	const model = document.model as { text?: unknown; loaded?: boolean; flush?: () => void; saveAs?: (path: string) => Promise<void> } | undefined;
	model?.flush?.();
	// Contents only its editor knows.
	if (model?.saveAs) {
		const path = await pickSavePath({ title: 'Save As', defaultPath: document.resource ?? document.title });
		if (path) await model.saveAs(path);
		return !!path;
	}
	if (typeof model?.text !== 'string' || model.loaded === false) {
		app.notifications.info(`"${document.title}" cannot be saved as text`);
		return false;
	}
	const path = await pickSavePath({ title: 'Save As', defaultPath: document.resource ?? (extname(document.title) ? document.title : `${document.title}.txt`), filters: FILTERS });
	if (!path) return false;
	const { text } = model as { text: string };
	await writeTextFileAt(path, text);
	if (CODE_EDITOR_TYPES.includes(document.typeId) || !document.resource) {
		document.resource = path;
		document.title = basename(path);
		document.dirty = false;
		if (model.text !== text) {
			(document.model as TextFileModel).saved?.mark(text);
			document.dirty = true;
		}
		await app.documents.restamp(document);
		app.documents.notifyContentChanged(document);
	} else {
		app.editorArea.open(fileDocument(app, path, new TextFileModel(text)));
	}
	app.notifications.success(`Saved "${basename(path)}"`, path);
	return true;
}

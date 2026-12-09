import FileText from '@lucide/svelte/icons/file-text';
import FolderOpen from '@lucide/svelte/icons/folder-open';
import FilePlus from '@lucide/svelte/icons/file-plus-2';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ContextKeys } from '#lib/core/context/context-key-service.ts';
import {
	basename,
	openTextFile,
	pickOpenPath,
	pickSavePath,
	revealInFileManager,
	saveTextFile
} from '#lib/app/native.ts';
import { freePath, nativeErrorMessage, readText as readTextFileAt, writeText as writeTextFileAt } from '#lib/app/native-project.ts';
import { samePath } from '#lib/core/paths/paths.ts';
import { isInsideArchive } from '#lib/app/archives.ts';
import { openFile as openInEditor } from '#lib/app/editor-resolver.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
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
			{ id: 'file.open', title: 'Open File…', icon: FolderOpen, keybinding: 'Mod+O', handler: () => openFile(app) },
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
		subs.add(
			app.menus.registerItems([
				{ menu: 'file', command: 'file.newTextFile', group: '1_new', order: 0 },
				{ menu: 'file', command: 'file.open', group: '1_new', order: 2 },
				{ menu: 'file', command: 'file.saveAs', group: '2_save', order: 2 },
				{ menu: 'file', command: 'file.revealInFileManager', group: '4_path' },
				{ menu: 'editor/tab/context', command: 'file.copyPath', group: '4_path', order: 1 },
				{ menu: 'editor/tab/context', command: 'file.revealInFileManager', group: '4_path', order: 2 }
			])
		);
	}
};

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
		save: (document: EditorDocument) => ({
			path: document.resource,
			title: document.title,
			dirty: document.dirty,
			text: document.dirty || !document.resource ? (document.model as TextFileModel).text : undefined
		}),
		restore: (state: unknown) => {
			const s = state as { path?: unknown; title?: unknown; dirty?: unknown; text?: unknown };
			const path = typeof s?.path === 'string' ? s.path : undefined;
			if (!path && typeof s?.text !== 'string') return undefined;
			const model = new TextFileModel(typeof s.text === 'string' ? s.text : '', typeof s.text === 'string');
			if (path && typeof s.text !== 'string') {
				readTextFileAt(path)
					.then((text) => (model.text = text))
					.catch((error) => app.reportError(error, `Could not read "${path}"`))
					.finally(() => (model.loaded = true));
			}
			return fileDocument(app, path, model, typeof s.title === 'string' ? s.title : undefined, s.dirty === true, typeId);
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
		save: async (document) => {
			if (!document.resource) {
				const saved = await saveAs(app, document);
				if (!saved) throw new Error('Save cancelled');
				return;
			}
			await writeTextFileAt(document.resource, model.text);
		}
	};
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

async function openFile(app: Application): Promise<void> {
	if (!isTauri()) {
		const file = await openTextFile({ title: 'Open File', filters: FILTERS });
		if (file) app.editorArea.open({ ...fileDocument(app, undefined, new TextFileModel(file.text)), title: file.name });
		return;
	}
	const path = await pickOpenPath({ title: 'Open File', filters: FILTERS });
	if (path) await openInEditor(app, path);
}

/** Reads a file into a text document; tells the user when it is not text. */
export async function textDocument(app: Application, path: string, typeId = TEXT_FILE_TYPE): Promise<DocumentInit | undefined> {
	let text: string;
	try {
		text = await readTextFileAt(path);
	} catch (error) {
		app.notifications.warn(`Cannot open "${basename(path)}" as text`, `${nativeErrorMessage(error)}. It may be a binary file; "Open With…" lists other editors.`);
		return undefined;
	}
	return fileDocument(app, path, new TextFileModel(text, true, isInsideArchive(app, path)), undefined, false, typeId);
}

/** Saves a document's text under a new path. Returns false when cancelled. */
async function saveAs(app: Application, document: EditorDocument | undefined): Promise<boolean> {
	if (!document) return false;
	const text = (document.model as { text?: unknown } | undefined)?.text;
	if (typeof text !== 'string') {
		app.notifications.info(`"${document.title}" cannot be saved as text`);
		return false;
	}
	if (!isTauri()) {
		await saveTextFile({ title: 'Save As', defaultName: `${document.title}.txt`, filters: FILTERS, text });
		return true;
	}
	const path = await pickSavePath({ title: 'Save As', defaultPath: document.resource ?? `${document.title}.txt`, filters: FILTERS });
	if (!path) return false;
	await writeTextFileAt(path, text);
	if (CODE_EDITOR_TYPES.includes(document.typeId)) {
		document.resource = path;
		document.title = basename(path);
		document.dirty = false;
		app.documents.notifyContentChanged(document);
	} else {
		app.editorArea.open(fileDocument(app, path, new TextFileModel(text)));
	}
	app.notifications.success(`Saved "${basename(path)}"`, path);
	return true;
}

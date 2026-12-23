import { editorsFor } from '#lib/app/editor-resolver.ts';
import FolderTree from '@lucide/svelte/icons/folder-tree';
import FilePlus from '@lucide/svelte/icons/file-plus';
import FolderPlus from '@lucide/svelte/icons/folder-plus';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { revealInFileManager } from '#lib/app/native.ts';
import { clipboardFilePaths, copyInto, setClipboardFilePaths } from '#lib/app/external-files.ts';
import { DEFAULT_ARCHIVES, canChangeArchive, canExtract, isLockedInArchive } from '#lib/app/archives.ts';
import { compress, extractArchive, freePath, nativeErrorMessage } from '#lib/app/native-project.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { basename, dirname, extname, join, samePath } from '#lib/core/paths/paths.ts';
import type { Grouping, Row, SortBy, SortOrder } from './tree';
import type { ExplorerModel } from './explorer-model.svelte';
import { explorerState } from './state.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'explorer.compactFolders': boolean;
		'explorer.compactSingleFile': boolean;
		'explorer.fileGrouping': Grouping;
		'explorer.indent': number;
		'explorer.indentGuides': 'always' | 'none';
		'explorer.thumbnails': boolean;
		'explorer.hoverPreview': boolean;
		'explorer.sortOrder': SortOrder;
		'explorer.sortBy': SortBy;
		'explorer.showHidden': boolean;
		'explorer.exclude': string[];
		'explorer.archivesAsFolders': string[];
		'explorer.changeArchives': boolean;
		'explorer.confirmDelete': boolean;
		'explorer.autoReveal': boolean;
		'explorer.openOnSingleClick': boolean;
	}
}

export const EXPLORER_PANEL = 'explorer.panel';
export const EXPLORER_CONTEXT_MENU = 'explorer/context';

/** The explorer state while the module is active (reactive). */
export function explorerModel(): ExplorerModel | undefined {
	return explorerState.model;
}

/** Paste is possible with explorer Cut or Copy, or files copied in the file manager. */
function updateCanPaste(app: Application): void {
	app.context.set('explorerCanPaste', !!explorerState.model?.clipboard || explorerState.systemFiles.length > 0);
}

/** Checks the system clipboard for files (copied in the file manager) so Paste is offered. */
export async function refreshSystemClipboard(app: Application): Promise<string[]> {
	explorerState.systemFiles = await clipboardFilePaths();
	updateCanPaste(app);
	return explorerState.systemFiles;
}

/** Context keys for the explorer's context menu, set right before it opens. */
export function setExplorerContext(app: Application, row: Row | undefined, count: number): void {
	app.context.set('explorerItem', !!row);
	app.context.set('explorerPath', row && row.kind !== 'group' ? row.path : app.project.root);
	app.context.set('explorerIsFolder', row?.kind === 'folder');
	app.context.set('explorerIsFile', row?.kind === 'file');
	app.context.set('explorerIsGroup', row?.kind === 'group');
	app.context.set('explorerMulti', count > 1);
	app.context.set('explorerExt', row?.kind === 'file' ? extname(row.path) : '');
	updateCanPaste(app);
	// Only zip files can be changed; other archives are for looking and extracting.
	const model = explorerState.model;
	const inArchive = !!row && !!model?.inArchive(row.path);
	app.context.set('explorerInArchive', inArchive);
	const locked = inArchive && isLockedInArchive(app, row!.path);
	app.context.set('explorerLocked', locked);
	app.context.set('explorerIsArchive', !!row?.entry?.archive);
	app.context.set('explorerCanExtract', !inArchive && !!row?.entry && !row.entry.isDir && canExtract(row.path));
	app.context.set('explorerReadOnlyFolder', locked || (!!row?.entry?.archive && !canChangeArchive(app, row.path)));
	// The editor all selected files open in ('' when they differ), for commands such as Compare Images.
	const selected = model?.selectedPaths() ?? [];
	const paths = selected.length ? selected : row && row.kind !== 'group' ? [row.path] : [];
	const editors = new Set(paths.map((p) => editorsFor(app, p)[0]?.editor.typeId ?? ''));
	app.context.set('explorerSelectionCount', paths.length);
	app.context.set('explorerSelectionEditor', editors.size === 1 ? [...editors][0] : '');
}

/** Target of a command: the right-clicked path, else the focused row. */
function targetOf(path: unknown): string | undefined {
	const model = explorerState.model;
	if (typeof path === 'string') return path;
	const row = model?.rowById(model.focused);
	return row ? (row.kind === 'group' ? row.members![0]!.path : row.path) : undefined;
}

/** Paths a command acts on: the selection passed by the menu, else the current selection. */
function pathsOf(path: unknown, paths: unknown): string[] {
	if (Array.isArray(paths) && paths.length) return paths as string[];
	if (typeof path === 'string') return [path];
	return explorerState.model?.selectedPaths() ?? [];
}

function rowFor(path: string | undefined): Row | undefined {
	const model = explorerState.model;
	if (!model || !path) return undefined;
	return model.rows.find((r): r is Row => r.kind !== 'input' && (samePath(r.path, path) || (r.kind === 'group' && !!r.members?.some((m) => samePath(m.path, path)))));
}

/**
 * Folder tree of the open project, like VS Code's explorer, with options
 * for compact folders, single-file chains, grouping files that share a
 * name, indentation and sorting.
 */
export const explorerModule: ModuleDefinition = {
	id: 'explorer',
	name: 'Explorer',
	category: 'Tools',
	description: 'Folder tree of the open project with compact paths, grouped files, rename, move and delete.',
	activation: 'startup',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.settings.register([
				{
					key: 'explorer.compactFolders',
					title: 'Compact Folders',
					description: 'Show a chain of folders that each contain only one folder on a single row, such as "src/lib/utils".',
					category: 'Explorer',
					type: 'boolean',
					default: true
				},
				{
					key: 'explorer.compactSingleFile',
					title: 'Compact Single Files',
					description: 'Also fold a lone file at the end of such a chain into the row, such as "docs/guide/intro.md". Needs Compact Folders.',
					category: 'Explorer',
					type: 'boolean',
					default: true
				},
				{
					key: 'explorer.fileGrouping',
					title: 'Group Files',
					description: 'Group files of one folder that share a name into a collapsible entry, like a folder.',
					category: 'Explorer',
					type: 'enum',
					default: 'extension',
					options: [
						{ value: 'off', label: 'Off' },
						{ value: 'extension', label: 'Same name, different extension (index.css, index.js)' },
						{ value: 'prefix', label: 'Same name before the first dot (App.svelte, App.test.ts)' }
					]
				},
				{
					key: 'explorer.thumbnails',
					title: 'Picture and Video Thumbnails',
					description: 'Show a small preview instead of the icon of pictures and videos. Videos need FFmpeg for formats the app cannot play.',
					category: 'Explorer',
					type: 'boolean',
					default: true
				},
				{
					key: 'explorer.hoverPreview',
					title: 'Preview on Hover',
					description: 'Show a larger preview of a picture or video (playing, without sound) when the pointer rests on it.',
					category: 'Explorer',
					type: 'boolean',
					default: true
				},
				{ key: 'explorer.indent', title: 'Indentation', description: 'Indentation per level, in pixels.', category: 'Explorer', type: 'number', default: 12, min: 4, max: 40, step: 1 },
				{
					key: 'explorer.indentGuides',
					title: 'Indent Guides',
					category: 'Explorer',
					type: 'enum',
					default: 'always',
					options: [
						{ value: 'always', label: 'Show' },
						{ value: 'none', label: 'Hide' }
					]
				},
				{
					key: 'explorer.sortOrder',
					title: 'Sort Order',
					category: 'Explorer',
					type: 'enum',
					default: 'foldersFirst',
					options: [
						{ value: 'foldersFirst', label: 'Folders first' },
						{ value: 'mixed', label: 'Folders and files mixed' },
						{ value: 'filesFirst', label: 'Files first' }
					]
				},
				{
					key: 'explorer.sortBy',
					title: 'Sort By',
					category: 'Explorer',
					type: 'enum',
					default: 'name',
					options: [
						{ value: 'name', label: 'Name' },
						{ value: 'type', label: 'Type (extension)' },
						{ value: 'modified', label: 'Last modified' }
					]
				},
				{ key: 'explorer.showHidden', title: 'Show Hidden Files', description: 'Show files and folders whose name starts with a dot.', category: 'Explorer', type: 'boolean', default: true },
				{
					key: 'explorer.exclude',
					title: 'Exclude',
					description: 'Glob patterns of files and folders to hide, matched against names and project-relative paths.',
					category: 'Explorer',
					type: 'json',
					default: ['.git', '.DS_Store', 'Thumbs.db']
				},
				{
					key: 'explorer.archivesAsFolders',
					title: 'Browse Archives as Folders',
					description: 'Extensions of archives that expand like folders. Empty the list to show them as plain files.',
					category: 'Explorer',
					type: 'json',
					default: DEFAULT_ARCHIVES
				},
				{ key: 'explorer.changeArchives', title: 'Change Files in Zip Archives', description: 'Save, add, rename and delete files inside zip files (also .jar and such) as in a folder. Other archives are always read-only.', category: 'Explorer', type: 'boolean', default: true },
				{ key: 'explorer.confirmDelete', title: 'Confirm Delete', category: 'Explorer', type: 'boolean', default: true },
				{
					key: 'explorer.autoReveal',
					title: 'Reveal Active File',
					description: 'Select the file of the active editor in the tree.',
					category: 'Explorer',
					type: 'boolean',
					default: true
				},
				{ key: 'explorer.openOnSingleClick', title: 'Open Files with a Single Click', category: 'Explorer', type: 'boolean', default: true }
			])
		);
		subs.add(
			app.panels.register({
				id: EXPLORER_PANEL,
				title: 'Explorer',
				icon: FolderTree,
				defaultLocation: 'left',
				toggleKeybinding: 'Mod+Shift+E',
				owner: id,
				component: () => import('./ExplorerPanel.svelte')
			})
		);
		subs.add(
			app.toolbar.register({
				id: 'explorer.toggle',
				label: 'Explorer',
				zone: ToolbarZones.start,
				order: 15,
				icon: FolderTree,
				command: `workbench.panel.${EXPLORER_PANEL}.toggle`,
				toggled: `panelShown.${EXPLORER_PANEL}`,
				owner: id
			})
		);

		const focus = 'explorerFocus';
		const commands = [
			{ id: 'explorer.newFile', title: 'New File…', icon: FilePlus, enablement: 'projectOpen' },
			{ id: 'explorer.newFolder', title: 'New Folder…', icon: FolderPlus, enablement: 'projectOpen' },
			{ id: 'explorer.open', title: 'Open' },
			{ id: 'explorer.rename', title: 'Rename…', keybinding: 'F2', when: focus },
			{ id: 'explorer.delete', title: 'Delete', keybinding: 'Delete', when: focus },
			{ id: 'explorer.deletePermanently', title: 'Delete Permanently', keybinding: 'Shift+Delete', when: focus },
			{ id: 'explorer.cut', title: 'Cut', keybinding: 'Mod+X', when: focus },
			{ id: 'explorer.copy', title: 'Copy', keybinding: 'Mod+C', when: focus },
			{ id: 'explorer.paste', title: 'Paste', keybinding: 'Mod+V', when: focus, enablement: 'explorerCanPaste' },
			{ id: 'explorer.duplicate', title: 'Duplicate', keybinding: 'Mod+D', when: focus },
			{ id: 'explorer.compress', title: 'Compress to Zip', when: focus },
			{ id: 'explorer.extract', title: 'Extract Archive', when: focus },
			{ id: 'explorer.copyPath', title: 'Copy Path', keybinding: 'Shift+Alt+C', when: focus },
			{ id: 'explorer.copyRelativePath', title: 'Copy Relative Path', when: focus },
			{ id: 'explorer.reveal', title: 'Reveal in File Explorer' },
			{ id: 'explorer.revealActiveFile', title: 'Reveal Active File in Explorer', enablement: 'projectOpen' },
			{ id: 'explorer.collapseAll', title: 'Collapse Folders in Explorer', enablement: 'projectOpen' },
			{ id: 'explorer.expandAll', title: 'Expand Folders in Explorer', enablement: 'projectOpen' },
			{ id: 'explorer.refresh', title: 'Refresh Explorer', enablement: 'projectOpen' },
			// Web version: files come in and go out through the browser (docs/decisions/0044).
			{ id: 'explorer.upload', title: 'Upload Files…', when: '!isTauri', enablement: 'projectOpen' },
			{ id: 'explorer.uploadFolder', title: 'Upload Folder…', when: '!isTauri', enablement: 'projectOpen' },
			{ id: 'explorer.download', title: 'Download', when: '!isTauri' }
		];
		const hidden = new Set(['explorer.open', 'explorer.reveal', 'explorer.download']);
		for (const c of commands) subs.add(app.commands.register({ ...c, category: 'Explorer', owner: id, hideFromPalette: hidden.has(c.id) }));

		const M = EXPLORER_CONTEXT_MENU;
		subs.add(
			app.menus.registerItems([
				{ menu: M, command: 'explorer.newFile', group: '1_new', order: 1, when: '!explorerReadOnlyFolder' },
				{ menu: M, command: 'explorer.newFolder', group: '1_new', order: 2, when: '!explorerReadOnlyFolder' },
				{ menu: M, command: 'explorer.open', group: '2_open', order: 1, when: 'explorerIsFile' },
				{ menu: M, command: 'explorer.cut', group: '3_clip', order: 1, when: 'explorerItem && !explorerLocked' },
				{ menu: M, command: 'explorer.copy', group: '3_clip', order: 2, when: 'explorerItem' },
				{ menu: M, command: 'explorer.paste', group: '3_clip', order: 3, when: '!explorerReadOnlyFolder' },
				{ menu: M, command: 'explorer.duplicate', group: '3_clip', order: 4, when: 'explorerItem && !explorerMulti && !explorerIsGroup && !explorerLocked' },
				{ menu: M, command: 'explorer.extract', title: 'Extract Here', group: '5_tools', order: -2, when: 'explorerCanExtract && !explorerMulti' },
				{ menu: M, command: 'explorer.compress', group: '5_tools', order: -1, when: 'explorerItem && !explorerInArchive' },
				{ menu: M, command: 'explorer.copyPath', group: '4_path', order: 1 },
				{ menu: M, command: 'explorer.copyRelativePath', group: '4_path', order: 2, when: 'explorerItem' },
				{ menu: M, command: 'explorer.reveal', title: 'Reveal in File Explorer', group: '4_path', order: 3, when: 'isTauri' },
				{ menu: M, command: 'explorer.upload', group: '1_new', order: 3, when: '!isTauri && !explorerReadOnlyFolder' },
				{ menu: M, command: 'explorer.uploadFolder', group: '1_new', order: 4, when: '!isTauri && !explorerReadOnlyFolder' },
				{ menu: M, command: 'explorer.download', group: '2_open', order: 2, when: '!isTauri && explorerIsFile' },
				{ menu: M, command: 'explorer.rename', group: '7_edit', order: 1, when: 'explorerItem && !explorerMulti && !explorerLocked' },
				{ menu: M, command: 'explorer.delete', group: '7_edit', order: 2, when: 'explorerItem && !explorerLocked' },
				{ menu: 'file/new', command: 'explorer.newFolder', title: 'Folder…', group: '2_basic', order: 0 },
				{ menu: 'file/new', command: 'explorer.newFile', title: 'File…', group: '2_basic', order: 1 }
			])
		);
	},

	async activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		const { ExplorerModel } = await import('./explorer-model.svelte');
		const m = new ExplorerModel(app);
		explorerState.model = m;
		subs.add({
			dispose: () => {
				m.dispose();
				if (explorerState.model === m) explorerState.model = undefined;
			}
		});

		const onFocus = () => void refreshSystemClipboard(app);
		window.addEventListener('focus', onFocus);
		subs.add({ dispose: () => window.removeEventListener('focus', onFocus) });
		void refreshSystemClipboard(app);

		const folderOf = (path: unknown) => {
			const target = targetOf(path);
			const row = rowFor(target);
			if (row) return m.targetFolder(row);
			return target ?? m.root;
		};
		const set = (command: string, handler: (path?: unknown, paths?: unknown) => unknown) => subs.add(app.commands.setHandler(command, handler));
		/** Refuses (with a message) when a path lies in an archive that cannot be changed. */
		const writable = (...paths: (string | undefined)[]) => {
			if (!paths.some((p) => p && m.inArchive(p) && isLockedInArchive(app, p))) return true;
			app.notifications.info('This archive is read-only', 'Extract it to change its contents.');
			return false;
		};
		const isArchive = (path: string | undefined) => !!path && !!rowFor(path)?.entry?.archive;
		const intoFolder = (path: unknown) => {
			const folder = folderOf(path);
			return writable(folder && isArchive(folder) ? join(folder, 'x') : folder) ? folder : undefined;
		};

		set('explorer.newFile', (path) => {
			const folder = intoFolder(path);
			if (!folder) return;
			app.workbench.showPanel(EXPLORER_PANEL);
			m.startCreate('newFile', folder);
		});
		set('explorer.newFolder', (path) => {
			const folder = intoFolder(path);
			if (!folder) return;
			app.workbench.showPanel(EXPLORER_PANEL);
			m.startCreate('newFolder', folder);
		});
		set('explorer.open', (path) => {
			const target = targetOf(path);
			if (target) return app.run('file.openPath', target);
		});
		set('explorer.rename', (path) => writable(targetOf(path)) && m.startRename(rowFor(targetOf(path))));
		set('explorer.delete', (path, paths) => writable(...pathsOf(path, paths)) && m.delete(pathsOf(path, paths)));
		set('explorer.deletePermanently', (path, paths) => writable(...pathsOf(path, paths)) && m.delete(pathsOf(path, paths), true));
		set('explorer.cut', async (path, paths) => {
			const list = pathsOf(path, paths);
			if (!writable(...list) || !list.length) return;
			m.setClipboard(list, true);
			// Replaces files copied earlier in the file manager, so Paste moves these.
			await navigator.clipboard.writeText(list.join('\n')).catch(() => undefined);
			await refreshSystemClipboard(app);
		});
		set('explorer.copy', async (path, paths) => {
			const list = pathsOf(path, paths);
			m.setClipboard(list, false);
			// Also on the system clipboard, so the file manager can paste them.
			await setClipboardFilePaths(list).catch(() => undefined);
			await refreshSystemClipboard(app);
		});
		set('explorer.paste', async (path) => {
			const folder = intoFolder(path);
			if (!folder) return;
			const system = await refreshSystemClipboard(app);
			const own = m.clipboard;
			const same = !!own && own.paths.length === system.length && own.paths.every((p, i) => samePath(p, system[i]!));
			// Files copied in the file manager since the explorer's own Cut or Copy are pasted as copies.
			if (system.length && !same) {
				const written = await copyInto(app, system.map((p) => ({ path: p })), folder);
				if (written[0]) await m.reveal(written[0]);
				return;
			}
			return m.paste(folder);
		});
		set('explorer.duplicate', (path) => {
			const target = targetOf(path);
			if (target && writable(target)) return m.duplicate(target);
		});
		set('explorer.compress', async (path, paths) => {
			const list = pathsOf(path, paths);
			if (!list.length) return;
			const name = list.length === 1 ? basename(list[0]!) : basename(dirname(list[0]!)) || 'Archive';
			try {
				const to = await freePath(dirname(list[0]!), `${rowFor(list[0]!)?.kind === 'folder' || list.length > 1 ? name : name.replace(/(.)\.[^.]+$/, '$1')}.zip`);
				await app.notifications.withProgress({ title: `Making ${basename(to)}` }, () => compress(list, to));
				app.project.notifyChanged([dirname(to)]);
				await m.reveal(to);
			} catch (error) {
				app.notifications.error('Compressing failed', nativeErrorMessage(error));
			}
		});
		set('explorer.extract', async (path) => {
			const target = targetOf(path);
			if (!target || !canExtract(target)) return void app.notifications.info('Select an archive first');
			try {
				const to = await freePath(dirname(target), basename(target).replace(/(\.tar)?\.[^.]+$/i, ''));
				await app.notifications.withProgress({ title: `Extracting ${basename(target)}` }, () => extractArchive(target, to));
				app.project.notifyChanged([dirname(to)]);
				await m.reveal(to);
			} catch (error) {
				app.notifications.error('Extracting failed', nativeErrorMessage(error));
			}
		});
		set('explorer.copyPath', async (path, paths) => {
			const list = pathsOf(path, paths);
			if (list.length) await navigator.clipboard.writeText(list.join('\n'));
		});
		set('explorer.copyRelativePath', async (path, paths) => {
			const list = pathsOf(path, paths).map((p) => app.project.relative(p));
			if (list.length) await navigator.clipboard.writeText(list.join('\n'));
		});
		set('explorer.reveal', async (path) => {
			const target = targetOf(path) ?? m.root;
			if (target) await revealInFileManager(target);
		});
		set('explorer.revealActiveFile', async () => {
			const path = app.editorArea.activeDocument?.resource;
			if (!path) return;
			app.workbench.showPanel(EXPLORER_PANEL);
			await m.reveal(path);
		});
		set('explorer.upload', async (path) => {
			const folder = intoFolder(path);
			if (!folder) return;
			const { chooseFiles } = await import('#lib/app/web-transfer.ts');
			const files = await chooseFiles();
			if (!files.length) return;
			const written = await copyInto(app, files.map((file) => ({ file })), folder);
			if (written[0]) await m.reveal(written[0]);
		});
		set('explorer.uploadFolder', async (path) => {
			const folder = intoFolder(path);
			if (!folder) return;
			const { chooseFiles, writeFolderUpload } = await import('#lib/app/web-transfer.ts');
			const files = await chooseFiles(true);
			if (!files.length) return;
			try {
				const written = await app.notifications.withProgress({ title: 'Uploading folder' }, (progress) =>
					writeFolderUpload(files, folder, (done, total) => progress.report({ fraction: done / total, message: `${done} of ${total} files` }))
				);
				app.project.notifyChanged([folder]);
				if (written) await m.reveal(written);
			} catch (error) {
				app.notifications.error('Upload failed', nativeErrorMessage(error));
			}
		});
		set('explorer.download', async (path, paths) => {
			const { downloadFile } = await import('#lib/app/web-transfer.ts');
			for (const p of pathsOf(path, paths)) {
				if (rowFor(p)?.kind === 'folder') continue;
				await downloadFile(p).catch((error) => app.notifications.error(`Could not download ${p}`, nativeErrorMessage(error)));
			}
		});
		set('explorer.collapseAll', () => m.collapseAll());
		set('explorer.expandAll', () => m.expandAll());
		set('explorer.refresh', () => m.reload());

		// Follow the active editor.
		subs.add(
			app.events.on('editor:activeChanged', () => {
				const path = app.editorArea.activeDocument?.resource;
				if (path && app.settings.get('explorer.autoReveal') && app.project.contains(path)) void m.reveal(path);
			})
		);
	}
};

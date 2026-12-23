import FolderOpen from '@lucide/svelte/icons/folder-open';
import History from '@lucide/svelte/icons/history';
import FolderX from '@lucide/svelte/icons/folder-x';
import AppWindow from '@lucide/svelte/icons/app-window';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleContext } from '#lib/app/module.ts';
import { openFile, openFileWith } from '#lib/app/editor-resolver.ts';
import { openNewWindow, pickFileOrFolder } from '#lib/app/native.ts';
import { openInDefaultApp, pickFolder, statPath } from '#lib/app/native-project.ts';
import { basename, dirname, extname } from '#lib/core/paths/paths.ts';
import { DisposableStore, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import { isTauri } from '#lib/core/platform/platform.ts';

/** Files that run when they are opened, by a double click in the file manager too. */
const PROGRAMS = new Set(
	'exe com scr pif bat cmd ps1 psm1 vbs vbe js jse ws wsf wsh hta msi msp msix appx appinstaller application appref-ms lnk url scf reg inf cpl msc chm hlp jar gadget settingcontent-ms library-ms search-ms iso img vhd vhdx diagcab xll py pyw pyz sh command tool workflow app pkg dmg desktop appimage run deb rpm apk'.split(' ')
);

export function runsWhenOpened(path: string): boolean {
	// Windows leaves out dots and spaces at the end of a name.
	return PROGRAMS.has(extname(path.replace(/[. ]+$/, '')));
}

/** Opens a file with the program of the system for it, after a question when the file itself would run. */
async function openOutside(app: Application, path: string): Promise<void> {
	if (runsWhenOpened(path)) {
		const answer = await app.dialogs.confirm({
			title: `Run "${basename(path)}"?`,
			message: 'This file is a program, or can start one. Run it only when you know where it comes from.',
			buttons: [
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' },
				{ id: 'run', label: 'Run', kind: 'danger' }
			],
			cancelId: 'cancel'
		});
		if (answer !== 'run') return;
	}
	await openInDefaultApp(path);
}

/**
 * Opening a folder as the workspace: Open (a file or a folder), Open Folder,
 * Open Recent, Close Folder, and the recent folders in the File menu.
 */
export function registerProjectCommands(ctx: ModuleContext): Disposable {
	const { app } = ctx;
	const store = new DisposableStore();
	const commands = [
		{
			// One dialog for both: a folder opens as the workspace, a file in its editor.
			id: 'workbench.open',
			title: 'Open…',
			icon: FolderOpen,
			keybinding: 'Mod+O',
			handler: async () => {
				if (!isTauri()) return app.run('file.open');
				const picked = await pickFileOrFolder('Open');
				if (!picked) return;
				if (picked.folder) await openFolder(app, picked.path);
				else await openFile(app, picked.path);
			}
		},
		{
			id: 'workspace.openFolder',
			title: 'Open Folder…',
			icon: FolderOpen,
			keybinding: 'Mod+Alt+O',
			handler: async (path?: unknown) => {
				const folder = typeof path === 'string' ? path : await pickFolder();
				if (folder) await openFolder(app, folder);
			}
		},
		{
			id: 'workspace.openRecent',
			title: 'Open Recent Folder…',
			icon: History,
			keybinding: 'Mod+R',
			handler: () => openRecent(app)
		},
		{
			id: 'file.openPath',
			title: 'Open File by Path',
			hideFromPalette: true,
			handler: (path?: unknown, typeId?: unknown) => (typeof path === 'string' ? openFile(app, path, typeof typeId === 'string' ? typeId : undefined) : undefined)
		},
		{
			id: 'file.openWith',
			title: 'Open With…',
			handler: (arg?: unknown) => {
				const path = typeof arg === 'string' ? (app.editorArea.documentOfView(arg)?.resource ?? arg) : app.editorArea.activeDocument?.resource;
				if (path) return openFileWith(app, path);
			}
		},
		{
			id: 'file.openInDefaultApp',
			title: 'Open in Default App',
			when: 'isTauri',
			handler: (arg?: unknown) => {
				const path = typeof arg === 'string' ? (app.editorArea.documentOfView(arg)?.resource ?? arg) : app.editorArea.activeDocument?.resource;
				if (path) return openOutside(app, path);
			}
		},
		{
			id: 'workbench.newWindow',
			title: 'New Window',
			icon: AppWindow,
			keybinding: 'Mod+Shift+N',
			handler: () => openNewWindow()
		},
		{
			id: 'workspace.openFolderInNewWindow',
			title: 'Open Folder in New Window…',
			icon: AppWindow,
			handler: async (path?: unknown) => {
				const folder = typeof path === 'string' ? path : await pickFolder();
				if (!folder) return;
				if (!(await statPath(folder).catch(() => null))?.isDir) {
					app.project.removeRecent(folder);
					app.notifications.warn(`"${folder}" no longer exists`);
					return;
				}
				await openNewWindow(folder);
			}
		},
		{
			id: 'workspace.closeFolder',
			title: 'Close Folder',
			icon: FolderX,
			enablement: 'projectOpen',
			handler: () => app.project.close()
		}
	];
	for (const c of commands) store.add(app.commands.register({ ...c, category: 'Workspace', owner: ctx.id }));
	store.add(
		app.menus.registerItems([
			{ menu: 'file', command: 'workbench.open', group: '1_open', order: 0 },
			// Open covers folders on Windows only (the native dialogs elsewhere pick one or the other).
			{ menu: 'file', command: 'workspace.openFolder', group: '1_open', order: 1, when: '!isWindows || !isTauri' },
			{ menu: 'file', command: 'workspace.openRecent', group: '1_open', order: 2 },
			{ menu: 'file/new', command: 'workbench.newWindow', title: 'Window', group: '1_window' },
			{ menu: 'file', command: 'workspace.closeFolder', group: '4_close', order: 9 },
			{ menu: 'explorer/context', command: 'file.openWith', group: '2_open', order: 2, when: 'explorerIsFile && !explorerMulti' },
			{ menu: 'editor/tab/context', command: 'file.openWith', group: '4_path', order: 0, when: 'activeEditorHasPath' },
			{ menu: 'explorer/context', command: 'file.openInDefaultApp', group: '2_open', order: 3, when: 'isTauri && explorerIsFile && !explorerMulti && !explorerInArchive' },
			{ menu: 'editor/tab/context', command: 'file.openInDefaultApp', group: '4_path', order: 1, when: 'isTauri && activeEditorHasPath' }
		])
	);
	return store;
}

export async function openFolder(app: Application, folder: string): Promise<void> {
	const entry = await statPath(folder).catch(() => null);
	if (entry && !entry.isDir) {
		app.notifications.warn(`"${basename(folder)}" is not a folder`);
		return;
	}
	if (!entry) {
		app.project.removeRecent(folder);
		app.notifications.warn(`"${folder}" no longer exists`);
		return;
	}
	await app.project.open(folder);
}

async function openRecent(app: Application): Promise<void> {
	const recent = app.project.recent;
	if (recent.length === 0) {
		app.notifications.info('No recent folders', 'Use "Open Folder…" to open one.');
		return;
	}
	const pick = await app.quickInput.show({
		placeholder: 'Open a recent folder',
		items: recent.map((path) => ({ id: path, label: basename(path), description: dirname(path) }))
	});
	if (pick) await openFolder(app, pick.id);
}

import FolderOpen from '@lucide/svelte/icons/folder-open';
import Eye from '@lucide/svelte/icons/eye';
import HardDrive from '@lucide/svelte/icons/hard-drive';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { compactLayout } from '#lib/core/platform/compact.svelte.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { FolderBrowser, type FolderView } from './folder-browser.svelte';
import { VIEWER_AUDIO, VIEWER_IMAGES, VIEWER_VIDEOS } from './media';
import { loadPlaces } from './places';
import { filesState } from './state.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'files.view': FolderView;
		'files.showHidden': boolean;
		'files.openOnSingleTap': boolean;
	}
}

export const PLACES_PANEL = 'files.places';
export const FOLDER_EDITOR = 'files.folder';
export const MEDIA_VIEWER = 'files.viewer';

/** The open folder window that `model` belongs to. */
function documentOf(app: Application, model: FolderBrowser) {
	return app.documents.all().find((d) => d.model === model);
}

/**
 * Shows `path` in the last used folder window (or a new one with `newTab`,
 * or when none is open) and brings that window to front.
 */
export function openFolderWindow(app: Application, path: string, newTab = false): void {
	const active = filesState.active;
	const document = active && documentOf(app, active);
	if (active && document && !newTab) {
		void active.navigate(path);
		const view = app.editorArea.viewsOfDocument(document.id)[0];
		if (view) app.editorArea.activate(view);
		return;
	}
	const model = new FolderBrowser(app, path);
	filesState.active = model;
	app.editorArea.open({ typeId: FOLDER_EDITOR, title: model.title || path, model });
}

/** The first standard folder (home, or the phone's internal storage). */
async function homeFolder(): Promise<string | undefined> {
	const { places, drives } = await loadPlaces();
	return places[0]?.path ?? drives[0]?.path;
}

/**
 * File explorer mode: the standard folders and drives in a side panel and
 * folder windows (details, list or icons) in the editor area, so the app
 * can stand in for the system file manager, on phones too.
 */
export const filesModule: ModuleDefinition = {
	id: 'files',
	name: 'File Explorer',
	category: 'Tools',
	description: 'Browse the whole computer or phone like a file manager: standard folders, drives, and folders as details or icons.',
	activation: 'startup',

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.settings.register([
				{
					key: 'files.view',
					title: 'Folder View',
					description: 'How folder windows show their contents.',
					category: 'File Explorer',
					type: 'enum',
					default: 'details',
					options: [
						{ value: 'details', label: 'Details' },
						{ value: 'list', label: 'List' },
						{ value: 'medium', label: 'Medium icons' },
						{ value: 'large', label: 'Large icons' }
					]
				},
				{ key: 'files.showHidden', title: 'Show Hidden Files', description: 'Show files and folders whose name starts with a dot.', category: 'File Explorer', type: 'boolean', default: false },
				{
					key: 'files.openOnSingleTap',
					title: 'Open with a Single Tap',
					description: 'On touch screens, open files and folders with one tap (a long press selects and shows the menu).',
					category: 'File Explorer',
					type: 'boolean',
					default: true
				}
			])
		);
		// Pictures, videos and audio: an "Open With" choice, and the phone's default in simple mode.
		const viewerDocument = (path: string) => ({ typeId: MEDIA_VIEWER, title: basename(path), resource: path });
		subs.add(
			app.editors.register({
				typeId: MEDIA_VIEWER,
				label: 'Viewer',
				icon: Eye,
				owner: id,
				component: () => import('./MediaViewer.svelte'),
				files: {
					extensions: [...VIEWER_IMAGES, ...VIEWER_VIDEOS, ...VIEWER_AUDIO],
					priority: 'option',
					simpleMode: 'viewer',
					open: async (path) => viewerDocument(path)
				},
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown })?.path;
						return typeof path === 'string' ? viewerDocument(path) : undefined;
					}
				}
			})
		);
		subs.add(
			app.panels.register({
				id: PLACES_PANEL,
				title: 'Places',
				icon: HardDrive,
				defaultLocation: 'left',
				owner: id,
				component: () => import('./PlacesPanel.svelte')
			})
		);
		subs.add(
			app.editors.register({
				typeId: FOLDER_EDITOR,
				label: 'Folder',
				icon: FolderOpen,
				owner: id,
				supportsDuplicate: false,
				component: () => import('./FolderEditor.svelte'),
				session: {
					save: (document) => ({ path: (document.model as FolderBrowser).path }),
					restore: (state) => {
						const path = (state as { path?: unknown } | undefined)?.path;
						if (typeof path !== 'string') return undefined;
						const model = new FolderBrowser(app, path);
						return { typeId: FOLDER_EDITOR, title: model.title || path, model };
					}
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'files.show',
				title: 'File Explorer',
				category: 'File Explorer',
				icon: HardDrive,
				keybinding: 'Mod+Shift+F2',
				owner: id,
				handler: async () => {
					const open = filesState.active && documentOf(app, filesState.active);
					const showOpen = () => {
						const view = open && app.editorArea.viewsOfDocument(open.id)[0];
						if (view) app.editorArea.activate(view);
					};
					if (compactLayout.active) {
						// Phones show one thing at a time: the button switches between the folder and the places.
						const folderInFront = !!open && app.editorArea.activeDocument === open && app.context.get('editorsShown') === true;
						if (folderInFront) return app.workbench.showPanel(PLACES_PANEL);
						if (open) {
							app.workbench.showEditors();
							return showOpen();
						}
						const home = await homeFolder();
						if (home) openFolderWindow(app, home);
						return;
					}
					// Like an activity bar button: a second press hides the places again.
					if (app.workbench.isPanelShown(PLACES_PANEL)) return app.workbench.togglePanel(PLACES_PANEL);
					if (open) showOpen();
					else {
						const home = await homeFolder();
						if (home) openFolderWindow(app, home);
					}
					app.workbench.showPanel(PLACES_PANEL);
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'files.openFolder',
				title: 'Open Folder Window',
				category: 'File Explorer',
				hideFromPalette: true,
				owner: id,
				handler: (path?: unknown, newTab?: unknown) => {
					if (typeof path === 'string') openFolderWindow(app, path, newTab === true);
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'files.newWindow',
				title: 'New Folder Window',
				category: 'File Explorer',
				icon: FolderOpen,
				owner: id,
				handler: async () => {
					const path = filesState.active?.path ?? (await homeFolder());
					if (path) openFolderWindow(app, path, true);
				}
			})
		);
		subs.add(
			app.toolbar.register({
				id: 'files.toggle',
				label: 'File Explorer',
				zone: ToolbarZones.start,
				order: 16,
				icon: HardDrive,
				command: 'files.show',
				toggled: `panelShown.${PLACES_PANEL}`,
				simple: true,
				owner: id
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'view', command: 'files.show', group: '3_files', order: 0 }]));
	}
};

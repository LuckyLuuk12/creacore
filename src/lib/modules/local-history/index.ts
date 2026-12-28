import { locale } from '#lib/i18n/index.ts';
import History from '@lucide/svelte/icons/history';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { LocalHistory } from './service.svelte';
import { historyState, type VersionModel } from './state.svelte';

export const HISTORY_PANEL = 'localHistory.versions';
export const VERSION_EDITOR = 'localHistory.version';

export function versionDocument(model: VersionModel) {
	return {
		typeId: VERSION_EDITOR,
		title: `${basename(model.path)} (${new Date(model.version.time).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })})`,
		resource: undefined,
		singletonKey: `${VERSION_EDITOR}:${model.version.id}`,
		model
	};
}

/** Local History: earlier versions of files saved in CreaCore, without git. */
export const localHistoryModule: ModuleDefinition = {
	id: 'local-history',
	name: 'Local History',
	category: 'Tools',
	description: 'Keeps earlier versions of the files you change in CreaCore for a month, to compare and put back. Works without git.',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.settings.register([
				{ key: 'localHistory.versions', title: 'Versions per File', description: 'How many earlier versions of each file are kept, for at most 30 days.', category: 'Local History', type: 'number', default: 50, min: 1, max: 500, step: 1 },
				{ key: 'localHistory.maxFileSize', title: 'Largest File (MB)', description: 'Files larger than this are not kept.', category: 'Local History', type: 'number', default: 25, min: 1, max: 100, step: 1 }
			])
		);
		const service = new LocalHistory(app);
		historyState.service = service;
		subs.add({ dispose: () => (historyState.service = undefined) });
		subs.add(app.files.registerOverwriteParticipant((path, reason) => service.keep(path, reason)));
		subs.add(app.files.onDidRename(({ from, to }) => void service.store.rename(from, to).then(() => service.revision++)));

		subs.add(
			app.panels.register({
				id: HISTORY_PANEL,
				title: 'Local History',
				icon: History,
				defaultLocation: 'left',
				owner: id,
				component: () => import('./HistoryPanel.svelte')
			})
		);
		subs.add(
			app.editors.register({
				typeId: VERSION_EDITOR,
				label: 'Earlier Version',
				icon: History,
				owner: id,
				component: () => import('./VersionEditor.svelte'),
				session: {
					save: (document) => document.model,
					restore: (state) => {
						const s = state as Partial<VersionModel>;
						return typeof s?.path === 'string' && typeof s.version?.id === 'string' ? versionDocument(s as VersionModel) : undefined;
					}
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'localHistory.show',
				title: 'Show Local History',
				category: 'File',
				icon: History,
				owner: id,
				handler: async (target?: unknown) => {
					// From the explorer: a path; from a tab: its view.
					const path = typeof target === 'string' ? (app.editorArea.documentOfView(target)?.resource ?? target) : undefined;
					if (path && !app.editorArea.activeDocument?.resource?.endsWith(path)) await app.run('file.openPath', path);
					app.workbench.showPanel(HISTORY_PANEL);
				}
			})
		);
		subs.add(
			app.menus.registerItems([
				{ menu: 'editor/tab/context', command: 'localHistory.show', group: '4_path', order: 3, when: 'activeEditorHasPath' },
				{ menu: 'explorer/context', command: 'localHistory.show', group: '4_path', order: 6, when: 'explorerIsFile && !explorerMulti && !explorerInArchive' },
				{ menu: 'file', command: 'localHistory.show', group: '3_save', order: 4 }
			])
		);
		subs.add(
			app.toolbar.register({
				id: 'localHistory.toggle',
				label: 'Local History',
				hiddenByDefault: true, needs: 'projectOpen || activeEditorHasPath', needsText: 'no folder or file is open',
				zone: ToolbarZones.start,
				order: 18,
				icon: History,
				command: `workbench.panel.${HISTORY_PANEL}.toggle`,
				toggled: `panelShown.${HISTORY_PANEL}`,
				owner: id
			})
		);
	}
};

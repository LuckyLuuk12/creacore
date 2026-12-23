import Search from '@lucide/svelte/icons/search';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { activeCodeView } from '#lib/modules/text-files/code/views.ts';
import { CAN_UNDO, HAS_RESULTS, SearchModel } from './search-model.svelte';
import { searchState } from './state.svelte';

export const SEARCH_PANEL = 'search.results';

/** Find in Files: searches and replaces text in the whole open folder. */
export const searchModule: ModuleDefinition = {
	id: 'search',
	name: 'Find in Files',
	category: 'Tools',
	description: 'Search the text of all files in the open folder, and replace it with a preview and undo.',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		const model = new SearchModel(app);
		searchState.model = model;
		subs.add({
			dispose: () => {
				model.dispose();
				searchState.model = undefined;
			}
		});
		subs.add(app.project.onDidChange(() => void model.run()));

		subs.add(
			app.panels.register({
				id: SEARCH_PANEL,
				title: 'Search',
				icon: Search,
				defaultLocation: 'left',
				owner: id,
				component: () => import('./SearchPanel.svelte')
			})
		);

		const show = () => {
			const view = activeCodeView(app);
			const selection = view?.hasFocus ? view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) : '';
			app.workbench.showPanel(SEARCH_PANEL);
			if (selection && !selection.includes('\n')) {
				model.pattern = selection;
				model.regex = false;
				void model.run();
			}
			model.focusRequest++;
		};
		const results = HAS_RESULTS;
		const commands = [
			{ id: 'search.findInFiles', title: 'Find in Files', keybinding: 'Mod+Shift+F', icon: Search, handler: () => ((model.replacing = false), show()) },
			{ id: 'search.replaceInFiles', title: 'Replace in Files', keybinding: 'Mod+Shift+H', handler: () => ((model.replacing = true), show()) },
			{
				id: 'search.inFolder',
				title: 'Find in Folder…',
				hideFromPalette: true,
				handler: (path?: unknown) => {
					if (typeof path === 'string') {
						model.include = path === app.project.root ? '' : `${app.project.relative(path).replace(/\\/g, '/')}/**`;
						model.showFilters = true;
					}
					show();
					void model.run();
				}
			},
			{ id: 'search.nextResult', title: 'Next Search Result', keybinding: 'F4', when: results, handler: () => model.step(1) },
			{ id: 'search.previousResult', title: 'Previous Search Result', keybinding: 'Shift+F4', when: results, handler: () => model.step(-1) },
			{ id: 'search.undoReplace', title: 'Undo Replace in Files', enablement: CAN_UNDO, handler: () => model.undoReplace() }
		];
		for (const c of commands) subs.add(app.commands.register({ ...c, category: 'Search', owner: id }));

		subs.add(
			app.menus.registerItems([
				{ menu: 'edit', command: 'search.findInFiles', group: '6_search', order: 1 },
				{ menu: 'edit', command: 'search.replaceInFiles', group: '6_search', order: 2 },
				{ menu: 'explorer/context', command: 'search.inFolder', group: '4_path', order: 5, when: 'explorerIsFolder && !explorerInArchive && !explorerIsArchive' }
			])
		);
		subs.add(
			app.toolbar.register({
				id: 'search.toggle',
				label: 'Search',
				zone: ToolbarZones.start,
				order: 15.5,
				needs: 'projectOpen',
				needsText: 'no folder is open',
				icon: Search,
				command: `workbench.panel.${SEARCH_PANEL}.toggle`,
				toggled: `panelShown.${SEARCH_PANEL}`,
				owner: id
			})
		);
	}
};

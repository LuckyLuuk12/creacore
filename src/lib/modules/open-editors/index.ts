import Files from '@lucide/svelte/icons/files';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';

export const OPEN_EDITORS_PANEL = 'workbench.openEditors';

/** Lists open documents with their dirty state. */
export const openEditorsModule: ModuleDefinition = {
	id: 'open-editors',
	name: 'Open Editors',
	description: 'A panel listing all open documents.',
	category: 'Tools',
	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.panels.register({
				id: OPEN_EDITORS_PANEL,
				title: 'Open Editors',
				icon: Files,
				defaultLocation: 'left',
				owner: id,
				component: () => import('./OpenEditorsPanel.svelte')
			})
		);
		subs.add(
			app.toolbar.register({
				id: 'openEditors.toggle',
				hiddenByDefault: true,
				label: 'Open Editors',
				zone: ToolbarZones.start,
				order: 20,
				icon: Files,
				command: `workbench.panel.${OPEN_EDITORS_PANEL}.toggle`,
				toggled: `panelShown.${OPEN_EDITORS_PANEL}`,
				owner: id
			})
		);
	}
};

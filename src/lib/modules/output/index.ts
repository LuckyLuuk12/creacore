import ScrollText from '@lucide/svelte/icons/scroll-text';
import type { ModuleDefinition } from '#lib/app/module.ts';

export const OUTPUT_PANEL = 'workbench.output';

/** The Output panel: application log with level filter. */
export const outputModule: ModuleDefinition = {
	id: 'output',
	name: 'Output',
	description: 'Shows the application log in a panel.',
	category: 'Tools',
	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.panels.register({
				id: OUTPUT_PANEL,
				title: 'Output',
				icon: ScrollText,
				defaultLocation: 'bottom',
				owner: id,
				component: () => import('./OutputPanel.svelte')
			})
		);
		subs.add(
			app.commands.register({
				id: 'workbench.showOutput',
				title: 'Show Output',
				category: 'View',
				icon: ScrollText,
				keybinding: 'Mod+Shift+U',
				owner: id,
				handler: () => app.workbench.showPanel(OUTPUT_PANEL)
			})
		);
		subs.add(
			app.menus.registerItems([
				{ menu: 'view', command: 'workbench.showOutput', title: 'Output', group: '3_views' },
				{ menu: 'help', command: 'workbench.showOutput', title: 'Show Logs', group: '2_dev' }
			])
		);
	}
};

import ScrollText from '@lucide/svelte/icons/scroll-text';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { backendLog } from '#lib/core/platform/backend-log.ts';
import type { LogLevel } from '#lib/core/logging/log-service.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'output.level': Exclude<LogLevel, 'trace'>;
		'output.slowAfter': number;
	}
}

export const OUTPUT_PANEL = 'workbench.output';

/** The Output panel: application log with level filter. */
export const outputModule: ModuleDefinition = {
	id: 'output',
	name: 'Output',
	description: 'Shows the application log in a panel.',
	category: 'Tools',
	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.settings.register([
				{
					key: 'output.level',
					title: 'Lowest Level in Output',
					description: 'Less important messages are left out. "Debug" also shows searches for files that turn out not to exist.',
					category: 'Output',
					type: 'enum',
					default: 'info',
					options: [
						{ value: 'debug', label: 'Debug' },
						{ value: 'info', label: 'Info' },
						{ value: 'warn', label: 'Warnings' },
						{ value: 'error', label: 'Errors' }
					]
				},
				{ key: 'output.slowAfter', title: 'Report Slow Work After', description: 'Seconds after which Output names file and folder work that has not finished. 0 never does.', category: 'Output', type: 'number', default: 10, min: 0, max: 600 }
			])
		);
		const slow = () => (backendLog.slowAfter = app.settings.get('output.slowAfter'));
		slow();
		subs.add(app.settings.watch('output.slowAfter', slow));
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

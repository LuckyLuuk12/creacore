import SquarePlay from '@lucide/svelte/icons/square-play';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { SCRIPT_FILES } from './scripts';
import { ProjectScripts, scriptsState } from './scripts.svelte';
import { isMobile } from '#lib/core/platform/platform.ts';

export const SCRIPTS_PANEL = 'scripts.panel';

/** Buttons for the scripts of a project. They run in the terminal, and only when pressed. */
export const scriptsModule: ModuleDefinition = {
	id: 'scripts',
	name: 'Project Scripts',
	desktopOnly: true,
	category: 'Tools',
	description: 'Lists the scripts of package.json, Cargo, Make and others, and runs them in the terminal.',
	enabledByDefault: false,
	suggestFor: { folder: (names) => ['package.json', 'cargo.toml', 'makefile', 'justfile', 'composer.json', 'deno.json'].some((n) => names.includes(n)) },
	dependencies: ['terminal'],

	register({ app, subscriptions: subs, id }) {
		/** Made when first asked for, so projects are not searched for nothing. */
		const model = () => (scriptsState.model ??= new ProjectScripts(app));
		scriptsState.open = model;
		subs.add({
			dispose: () => {
				scriptsState.open = undefined;
				scriptsState.model?.dispose();
				scriptsState.model = undefined;
			}
		});
		subs.add(
			app.panels.register({
				id: SCRIPTS_PANEL,
				title: 'Scripts',
				icon: SquarePlay,
				defaultLocation: 'left',
				owner: id,
				component: () => import('./ScriptsPanel.svelte')
			})
		);
		subs.add(
			app.commands.register({
				id: 'scripts.run',
				title: 'Run Script…',
				category: 'Terminal',
				icon: SquarePlay,
				owner: id,
				enablement: 'projectOpen',
				handler: async () => {
					const m = model();
					await m.load();
					const items = m.groups.flatMap((g, i) => g.scripts.map((s, j) => ({ id: `${i}:${j}`, label: s.name, description: s.detail ?? s.command, group: g.file })));
					if (!items.length) return void app.notifications.info('No scripts in this project');
					const picked = await app.quickInput.show({ placeholder: 'Script to run', items });
					if (!picked) return;
					const [i, j] = picked.id.split(':').map(Number);
					await m.start(m.groups[i!]!, m.groups[i!]!.scripts[j!]!);
				}
			})
		);
		const names = new Set(SCRIPT_FILES.map((f) => f.toLowerCase()));
		subs.add(app.contents.register('scripts', (path) => names.has(path.slice(path.lastIndexOf('/') + 1))));
		subs.add(app.toolbar.register({ id: 'scripts.toggle', label: 'Scripts', icon: SquarePlay, zone: ToolbarZones.start, order: 41, situational: true, hiddenByDefault: isMobile, needs: 'folderHas.scripts', needsText: 'no scripts in this folder', command: `workbench.panel.${SCRIPTS_PANEL}.toggle`, toggled: `panelShown.${SCRIPTS_PANEL}`, owner: id }));
	}
};

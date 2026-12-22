import Blocks from '@lucide/svelte/icons/blocks';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { pickOpenPath } from '#lib/app/native.ts';
import { createPath, pickFolder, statPath, writeText } from '#lib/app/native-project.ts';
import { join } from '#lib/core/paths/paths.ts';
import type { StateStorage } from '#lib/core/persistence/state-storage.ts';
import { PluginService, pluginState } from './service.svelte';

/** Reads installed plugins before the modules start, so that their tabs and panels can be restored. */
export async function installedPlugins(storage: StateStorage): Promise<ModuleDefinition[]> {
	const service = new PluginService(storage);
	pluginState.service = service;
	return service.load();
}

/** Plugins made by others: installing, removing and developing them. See docs/decisions/0052-plugins.md. */
export const pluginHostModule: ModuleDefinition = {
	id: 'plugin-host',
	name: 'Installed Plugins',
	category: 'Core',
	description: 'Runs plugins made by others, each closed off from CreaCore and with only the permissions you agreed to. Turning this off stops them all.',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		const service = () => pluginState.service!;
		const category = 'Plugins';
		const report = (title: string) => (error: unknown) => app.reportError(error, title);
		const load = async (folder: string) => {
			const plugin = await service().install(app, folder, true);
			if (plugin) app.notifications.success(`"${plugin.manifest.name}" is loaded`, 'After a change, run "Reload Plugins in Development".');
		};
		const add = (command: string, title: string, handler: (arg?: unknown) => Promise<void>, failed: string) => subs.add(app.commands.register({ id: command, title, category, icon: Blocks, owner: id, handler: (arg?: unknown) => handler(arg).catch(report(failed)) }));

		add(
			'plugins.install',
			'Install a Plugin…',
			async () => {
				const path = await pickOpenPath({ title: 'Install a Plugin', filters: [{ name: 'CreaCore plugin', extensions: ['ccplugin', 'zip'] }] });
				const plugin = path && (await service().install(app, path));
				if (plugin) app.notifications.success(`"${plugin.manifest.name}" is installed`);
			},
			'The plugin was not installed'
		);
		add(
			'plugins.loadFolder',
			'Load a Plugin in Development…',
			async (arg) => {
				const folder = typeof arg === 'string' ? arg : await pickFolder('Folder of the Plugin');
				if (folder) await load(folder);
			},
			'The plugin was not loaded'
		);
		add(
			'plugins.reload',
			'Reload Plugins in Development',
			async () => {
				const mine = service().plugins.filter((p) => p.folder);
				if (!mine.length) return void app.notifications.info('No plugin is in development');
				for (const p of mine) await service().install(app, p.folder!, true);
				app.notifications.success(mine.length === 1 ? `"${mine[0]!.manifest.name}" is reloaded` : `${mine.length} plugins are reloaded`);
			},
			'The plugin was not reloaded'
		);
		add(
			'plugins.new',
			'New Plugin…',
			async () => {
				const root = app.project.root;
				if (!root) return void app.notifications.info('Open a folder first', 'The plugin is made in it.');
				const name = await app.dialogs.prompt({
					title: 'New Plugin',
					message: 'Its id, in lowercase letters, digits and dashes. A folder with this name is made in the open folder.',
					value: 'my-plugin',
					validate: (value) => (/^[a-z][a-z0-9-]{1,58}$/.test(value) ? undefined : 'Use lowercase letters, digits and dashes, starting with a letter.')
				});
				if (!name) return;
				const folder = join(root, name);
				if (await statPath(folder).catch(() => null)) throw new Error(`"${name}" exists already.`);
				const [manifest, main, types] = await Promise.all([import('./template/creacore.json?raw'), import('./template/main.js?raw'), import('./template/creacore.txt?raw')]);
				await createPath(folder, true);
				await writeText(join(folder, 'creacore.json'), manifest.default.replace('"word-count"', JSON.stringify(name)));
				await writeText(join(folder, 'main.js'), main.default);
				await writeText(join(folder, 'creacore.d.ts'), types.default);
				app.project.notifyChanged([root]);
				await app.run('file.openPath', join(folder, 'main.js'));
				await load(folder);
			},
			'The plugin was not made'
		);
		add(
			'plugins.uninstall',
			'Uninstall a Plugin…',
			async (arg) => {
				const { plugins } = service();
				const picked = typeof arg === 'string' ? arg : (await app.quickInput.show({ placeholder: 'Plugin to uninstall', items: plugins.map((p) => ({ id: p.manifest.id, label: p.manifest.name, description: p.manifest.version })) }))?.id;
				const plugin = plugins.find((p) => p.manifest.id === picked);
				if (!plugin) return;
				const choice = await app.dialogs.confirm({
					title: `Uninstall "${plugin.manifest.name}"?`,
					message: plugin.folder ? 'Its folder stays where it is. What the plugin saved in CreaCore is deleted.' : 'The plugin and what it saved are deleted.',
					buttons: [
						{ id: 'yes', label: 'Uninstall', kind: 'danger' },
						{ id: 'no', label: 'Cancel', kind: 'secondary' }
					],
					cancelId: 'no'
				});
				if (choice === 'yes') await service().uninstall(app, plugin.manifest.id);
			},
			'The plugin was not uninstalled'
		);
	}
};

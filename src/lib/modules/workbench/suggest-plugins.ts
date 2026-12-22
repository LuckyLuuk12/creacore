import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleInfo } from '#lib/app/module-host.ts';
import { listDir } from '#lib/app/native-project.ts';
import { DisposableStore, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import { extname } from '#lib/core/paths/paths.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { EditorTypes } from './ids';

/** The plugin to offer for an opened file or folder: off by default, not refused, not offered before. */
export function pluginFor(modules: readonly ModuleInfo[], asked: readonly string[], found: { ext?: string; names?: string[] }): ModuleInfo | undefined {
	return modules.find(
		(m) => !m.enabled && !m.declined && !asked.includes(m.id) && ((!!found.ext && m.suggestFor?.files?.includes(found.ext)) || (!!found.names && !!m.suggestFor?.folder?.(found.names)))
	);
}

/**
 * Plugins for special uses are off until something is opened that they are
 * for; then they are offered, each only once.
 */
export function suggestPlugins(app: Application): Disposable {
	const store = new PersistedDocument<{ asked: string[] }>(app.storage, { key: 'suggestions', version: 1, defaults: () => ({ asked: [] }) });
	const loaded = store.load().catch(() => undefined);
	const subs = new DisposableStore();

	async function offer(found: { ext?: string; names?: string[] }, path?: string) {
		await loaded;
		const plugin = pluginFor(app.modules.list(), store.value.asked ?? [], found);
		if (!plugin) return;
		store.update((d) => {
			d.asked = [...(d.asked ?? []), plugin.id];
		});
		app.notifications.notify({
			title: `Turn on the plugin "${plugin.name}"?`,
			message: plugin.description,
			timeout: 0,
			actions: [
				{
					label: 'Turn On',
					primary: true,
					run: async () => {
						await app.modules.enable(plugin.id);
						const type = path && app.editors.all().find((t) => t.owner === plugin.id && found.ext && t.files?.extensions?.includes(found.ext));
						if (type) await app.run('file.openPath', path, type.typeId);
					}
				},
				{ label: 'All Plugins', run: () => void app.run('preferences.openPlugins') }
			]
		});
	}

	subs.add(
		app.events.on('editor:activeChanged', () => {
			const path = app.editorArea.activeDocument?.resource;
			const ext = path && extname(path).toLowerCase();
			if (ext) void offer({ ext }, path);
		})
	);
	const folder = async () => {
		const { root } = app.project;
		if (!root) return;
		const names = (await listDir(root).catch(() => [])).map((e) => e.name.toLowerCase());
		if (app.project.root === root) await offer({ names });
	};
	subs.add(app.project.onDidChange(() => void folder()));
	void folder();
	return subs;
}

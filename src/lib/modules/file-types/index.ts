import FileCheck from '@lucide/svelte/icons/file-check';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { nativeErrorMessage, statPath } from '#lib/app/native-project.ts';
import { os, isTauri } from '#lib/core/platform/platform.ts';
import { applyToOthers, EXPLORER_ICONS, invoke, register, type ExplorerIcons } from './explorer.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'system.registerFileTypes': boolean;
		'system.explorerIcons': ExplorerIcons;
		'system.explorerIconsForOthers': boolean;
	}
}

const OPEN_PATHS_EVENT = 'creacore://open-paths';

/** Opens files the app was started with or that a second launch passed on. */
async function openPaths(app: Application, paths: string[]): Promise<void> {
	for (const path of paths) {
		try {
			const entry = await statPath(path);
			if (entry?.isDir) await app.project.open(path);
			else await app.run('file.openPath', path);
		} catch (error) {
			app.notifications.error(`Could not open "${path}"`, nativeErrorMessage(error));
		}
	}
}

/**
 * Ties CreaCore into the system: files opened from Explorer (or passed on
 * the command line) open here, and on Windows CreaCore registers for every
 * type it can open, so it shows up in "Open with" and Default apps while
 * Explorer keeps its thumbnails. See docs/decisions/0031-windows-file-types.md.
 */
export const fileTypesModule: ModuleDefinition = {
	id: 'file-types',
	name: 'File Types',
	desktopOnly: true,
	category: 'System',
	description: 'Opens files from Explorer and registers CreaCore with Windows for the file types it can open.',
	activation: 'startup',

	register(ctx) {
		const { app, subscriptions: subs } = ctx;
		const windows = os === 'windows' && isTauri();
		subs.add(
			app.settings.register([
				{
					key: 'system.registerFileTypes',
					title: 'Offer CreaCore for Its File Types',
					description:
						'On Windows, list CreaCore under "Open with" and in Settings > Default apps for every file type it opens. Nothing becomes the default unless you choose it there; Explorer keeps showing thumbnails and previews, and other files get the icon of their type.',
					category: 'System',
					type: 'boolean',
					default: true
				},
				{
					key: 'system.explorerIcons',
					title: 'Icons in Windows File Explorer',
					description: 'The collection Explorer shows for files that CreaCore opens. Pictures and videos show a preview instead.',
					category: 'File Icons',
					type: 'enum',
					default: 'same',
					options: EXPLORER_ICONS,
					hidden: !windows
				},
				{
					key: 'system.explorerIconsForOthers',
					title: 'Chosen Icons for Files of Other Apps',
					description: 'Explorer also shows the icons you chose per file type when another app opens those files. Turning this off brings the icons of those apps back.',
					category: 'File Icons',
					type: 'boolean',
					default: false,
					hidden: !windows
				}
			])
		);
		if (!windows) return;
		const commands = [
			{
				id: 'system.registerFileTypes',
				title: 'Register CreaCore for Its File Types',
				handler: async () => {
					try {
						await register(app, true);
						app.notifications.success('CreaCore is registered', 'It is listed under "Open with" for the types it opens.');
					} catch (error) {
						app.notifications.error('Could not register the file types', nativeErrorMessage(error));
					}
				}
			},
			{
				id: 'system.unregisterFileTypes',
				title: 'Remove CreaCore From "Open With"',
				handler: async () => {
					try {
						await invoke('file_types_unregister');
						app.notifications.info('CreaCore was removed', 'Turn off "Offer CreaCore for Its File Types" to keep it that way.');
					} catch (error) {
						app.notifications.error('Could not remove the registration', nativeErrorMessage(error));
					}
				}
			},
			{
				id: 'system.applyExplorerIcons',
				title: 'Update Icons in Windows File Explorer',
				handler: async () => {
					try {
						if (app.settings.get('system.registerFileTypes')) await register(app, true);
						await applyToOthers(app, true);
						app.notifications.success('The icons are up to date', 'Explorer can take a moment to show them.');
					} catch (error) {
						app.notifications.error('Could not update the icons', nativeErrorMessage(error));
					}
				}
			},
			{
				id: 'system.chooseDefaultApps',
				title: 'Choose Which Files CreaCore Opens…',
				handler: async () => {
					await register(app, true).catch(() => false);
					await invoke('file_types_open_settings').catch((error) => app.notifications.error('Could not open Settings', nativeErrorMessage(error)));
				}
			}
		];
		for (const command of commands) subs.add(app.commands.register({ ...command, category: 'System', icon: FileCheck, owner: ctx.id }));
	},

	activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		if (!isTauri()) return;
		// Files from the command line open once the editors are in place.
		let ready = false;
		const take = () => void invoke<string[]>('launch_paths').then((paths) => openPaths(app, paths));
		subs.add(
			app.events.on('app:ready', () => {
				ready = true;
				take();
			})
		);
		void import('@tauri-apps/api/event').then(async ({ listen }) => {
			const unlisten = await listen(OPEN_PATHS_EVENT, () => ready && take());
			subs.add({ dispose: unlisten });
		});
		if (os !== 'windows') return;
		const failed = (error: unknown) => ctx.log.warn(`File type registration failed: ${nativeErrorMessage(error)}`);
		const sync = async () => {
			await (app.settings.get('system.registerFileTypes') ? register(app, false) : invoke('file_types_unregister')).catch(failed);
			await applyToOthers(app).catch(failed);
		};
		// One after the other: both write the same places in the registry.
		let last = Promise.resolve();
		let timer: ReturnType<typeof setTimeout>;
		const schedule = (ms: number) => {
			clearTimeout(timer);
			timer = setTimeout(() => (last = last.then(sync)), ms);
		};
		// After startup, so editors of every module are known.
		schedule(5000);
		subs.add({ dispose: () => clearTimeout(timer) });
		const keys = ['system.registerFileTypes', 'system.explorerIcons', 'system.explorerIconsForOthers', 'workbench.iconTheme', 'workbench.fileIcons'];
		subs.add(app.settings.onDidChange((e) => e.keys.some((key) => keys.includes(key)) && schedule(1000)));
	}
};

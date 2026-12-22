import FileCheck from '@lucide/svelte/icons/file-check';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { nativeErrorMessage, statPath } from '#lib/app/native-project.ts';
import { materialIconFile, materialIconId } from '#lib/core/icons/material-icons.ts';
import { os, isTauri } from '#lib/core/platform/platform.ts';
import { codeExtensions } from '#lib/modules/text-files/code/languages.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'system.registerFileTypes': boolean;
	}
}

const OPEN_PATHS_EVENT = 'creacore://open-paths';
const PLAIN_TEXT = ['txt', 'log', 'ini', 'cfg', 'conf', 'env', 'csv', 'tsv'];

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('@tauri-apps/api/core');
	return invoke<T>(command, args);
}

/** Every extension an editor opens, plus the languages of the code editor. */
export function supportedExtensions(app: Application): string[] {
	const exts = new Set<string>();
	for (const editor of app.editors.all()) {
		for (const ext of editor.files?.extensions ?? []) if (ext !== '*') exts.add(ext.toLowerCase());
	}
	for (const ext of [...codeExtensions(), ...PLAIN_TEXT]) exts.add(ext.toLowerCase());
	return [...exts].sort();
}

async function register(app: Application, force: boolean): Promise<boolean> {
	const types = supportedExtensions(app).map((ext) => ({ ext, description: `${ext.toUpperCase()} File`, icon: materialIconId({ name: `file.${ext}` }) }));
	if (await invoke<boolean>('file_types_current', { types, force })) return false;
	// Windows shows the icons of the explorer for files that have no thumbnail.
	const icons: Record<string, string> = {};
	await Promise.all(
		[...new Set(types.map((t) => t.icon))].map(async (id) => {
			const url = materialIconFile(id);
			const svg = url && (await fetch(url).then((r) => (r.ok ? r.text() : undefined), () => undefined));
			if (svg) icons[id] = svg;
		})
	);
	return invoke<boolean>('file_types_register', { types, icons, force });
}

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
		subs.add(
			app.events.on('app:ready', () => {
				void invoke<string[]>('launch_paths').then((paths) => openPaths(app, paths));
			})
		);
		void import('@tauri-apps/api/event').then(async ({ listen }) => {
			const unlisten = await listen<string[]>(OPEN_PATHS_EVENT, (event) => void openPaths(app, event.payload));
			subs.add({ dispose: unlisten });
		});
		if (os !== 'windows') return;
		const sync = () => {
			const on = app.settings.get('system.registerFileTypes') !== false;
			const job = on ? register(app, false) : invoke('file_types_unregister');
			void job.catch((error) => ctx.log.warn(`File type registration failed: ${nativeErrorMessage(error)}`));
		};
		// After startup, so editors of every module are known.
		const timer = setTimeout(sync, 5000);
		subs.add({ dispose: () => clearTimeout(timer) });
		subs.add(app.settings.onDidChange((e) => e.keys.includes('system.registerFileTypes') && sync()));
	}
};

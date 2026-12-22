import ChartBarBig from '@lucide/svelte/icons/chart-bar-big';
import Files from '@lucide/svelte/icons/files';
import TextCursorInput from '@lucide/svelte/icons/text-cursor-input';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { statPath } from '#lib/app/native-project.ts';
import { basename, dirname } from '#lib/core/paths/paths.ts';
import { explorerState } from '#lib/modules/explorer/state.svelte.ts';

export const RENAME_EDITOR = 'fileTools.rename';
export const DUPLICATES_EDITOR = 'fileTools.duplicates';
export const USAGE_EDITOR = 'fileTools.usage';

const folderDocument = (typeId: string, root: string) => ({
	typeId,
	title: `${typeId === USAGE_EDITOR ? 'Disk Usage' : 'Duplicates'}: ${basename(root) || root}`,
	singletonKey: `${typeId}:${root}`,
	model: { root }
});

/** Renaming many files at once, finding duplicates, and seeing what takes the space. */
export const fileToolsModule: ModuleDefinition = {
	id: 'file-tools',
	name: 'File Tools',
	category: 'Tools',
	description: 'Rename many files at once with a preview, find files with the same contents, and see what takes the space in a folder.',

	register({ app, subscriptions: subs, id }) {
		subs.add(app.editors.register({ typeId: RENAME_EDITOR, label: 'Rename Several', icon: TextCursorInput, owner: id, component: () => import('./RenameEditor.svelte') }));
		const session = (typeId: string) => ({
			save: (d: { model: unknown }) => d.model,
			restore: (state: unknown) => {
				const root = (state as { root?: unknown })?.root;
				return typeof root === 'string' ? folderDocument(typeId, root) : undefined;
			}
		});
		subs.add(app.editors.register({ typeId: DUPLICATES_EDITOR, label: 'Duplicates', icon: Files, owner: id, component: () => import('./DuplicatesEditor.svelte'), session: session(DUPLICATES_EDITOR) }));
		subs.add(app.editors.register({ typeId: USAGE_EDITOR, label: 'Disk Usage', icon: ChartBarBig, owner: id, component: () => import('./UsageEditor.svelte'), session: session(USAGE_EDITOR) }));

		/** The folder a command is for: the given one, the folder of the given file, or the open folder. */
		const folderOf = async (arg: unknown) => {
			if (typeof arg !== 'string') return app.project.root;
			return (await statPath(arg).catch(() => null))?.isDir ? arg : dirname(arg);
		};
		const open = (typeId: string) => async (arg?: unknown) => {
			const root = await folderOf(arg);
			if (root) app.editorArea.open(folderDocument(typeId, root));
			else app.notifications.info('Open a folder first');
		};
		subs.add(
			app.commands.register({
				id: 'fileTools.rename',
				title: 'Rename Several Files…',
				category: 'File',
				icon: TextCursorInput,
				owner: id,
				handler: (path?: unknown, paths?: unknown) => {
					const list = Array.isArray(paths) && paths.length ? (paths as string[]) : (explorerState.model?.selectedPaths() ?? []);
					if (list.length < 2) return void app.notifications.info('Select the files first', 'Select two or more files in the explorer, then choose Rename Several Files.');
					app.editorArea.open({ typeId: RENAME_EDITOR, title: `Rename ${list.length} Files`, model: { paths: [...list] } });
				}
			})
		);
		subs.add(app.commands.register({ id: 'fileTools.duplicates', title: 'Find Duplicate Files', category: 'File', icon: Files, owner: id, handler: open(DUPLICATES_EDITOR) }));
		subs.add(app.commands.register({ id: 'fileTools.usage', title: 'Show Disk Usage', category: 'File', icon: ChartBarBig, owner: id, handler: open(USAGE_EDITOR) }));
		subs.add(
			app.menus.registerItems([
				{ menu: 'explorer/context', command: 'fileTools.rename', title: 'Rename Several…', group: '7_edit', order: 1, when: 'explorerMulti && !explorerInArchive' },
				{ menu: 'explorer/context', command: 'fileTools.usage', title: 'Disk Usage', group: '5_tools', order: 1, when: 'explorerIsFolder && !explorerMulti && !explorerInArchive' },
				{ menu: 'explorer/context', command: 'fileTools.duplicates', title: 'Find Duplicates', group: '5_tools', order: 2, when: 'explorerIsFolder && !explorerMulti && !explorerInArchive' }
			])
		);
	}
};

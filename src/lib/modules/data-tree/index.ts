import ListTree from '@lucide/svelte/icons/list-tree';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { showAs, textDocument, textSession } from '#lib/modules/text-files/index.ts';

export const DATA_EDITOR = 'data.tree';
// Kept beside `formats.ts` so that the readers load with the editor.
const EXTENSIONS = ['json', 'jsonc', 'json5', 'jsonl', 'ndjson', 'geojson', 'webmanifest', 'mcmeta', 'yaml', 'yml', 'toml'];

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'data.openAsTree': boolean;
	}
}

/** JSON, YAML and TOML as a tree or table, with values to change in place. */
export const dataTreeModule: ModuleDefinition = {
	id: 'data-tree',
	name: 'Data Tree',
	category: 'Editors',
	description: 'Shows JSON, YAML and TOML files as a tree to fold, search and edit, and lists of objects as a table. Comments and layout of the file stay.',
	dependencies: ['text-files'],

	register({ app, subscriptions: subs, id }) {
		subs.add(app.settings.register([{ key: 'data.openAsTree', type: 'boolean', default: false, title: 'Open Data Files as Tree', description: 'JSON, YAML and TOML files open as a tree instead of as text. Either way the other is one click away.', category: 'Data Files' }]));
		subs.add(
			app.editors.register({
				typeId: DATA_EDITOR,
				label: 'Data Tree',
				icon: ListTree,
				owner: id,
				component: () => import('./DataEditor.svelte'),
				files: {
					extensions: EXTENSIONS,
					first: EXTENSIONS,
					get priority() {
						return app.settings.get('data.openAsTree') ? ('default' as const) : ('option' as const);
					},
					open: (path) => textDocument(app, path, DATA_EDITOR)
				},
				session: textSession(app, DATA_EDITOR)
			})
		);
		subs.add(app.commands.register({ id: 'data.showTree', title: 'Show as Tree', category: 'Data', icon: ListTree, owner: id, handler: () => showAs(app, DATA_EDITOR) }));
		subs.add(app.menus.registerItems([{ menu: 'editor/title', command: 'data.showTree', group: 'navigation', order: 1, when: `(${EXTENSIONS.map((e) => `activeEditorExt == ${e}`).join(' || ')}) && activeEditorType != ${DATA_EDITOR}` }]));
	}
};

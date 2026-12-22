import Table from '@lucide/svelte/icons/table-2';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, writeText } from '#lib/app/native-project.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';

export const TABLE_EDITOR = 'tables.editor';
const EMPTY = 'Column 1,Column 2,Column 3\n,,\n,,\n,,\n';

/** Tables: CSV and TSV files as a grid to edit, sort, filter and chart. */
export const tablesModule: ModuleDefinition = {
	id: 'tables',
	name: 'Tables',
	category: 'Editors',
	description: 'Opens CSV and TSV files as a table: edit, sort and filter, add rows and columns, and draw a chart of the selection.',
	dependencies: ['text-files'],

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.editors.register({
				typeId: TABLE_EDITOR,
				label: 'Table',
				icon: Table,
				owner: id,
				component: () => import('./TableEditor.svelte'),
				files: { extensions: ['csv', 'tsv', 'tab'], priority: 'default', open: (path) => textDocument(app, path, TABLE_EDITOR) },
				session: textSession(app, TABLE_EDITOR)
			})
		);
		subs.add(
			app.commands.register({
				id: 'tables.new',
				title: 'New Table',
				category: 'File',
				icon: Table,
				owner: id,
				handler: async () => {
					const root = app.project.root;
					if (!root) return void app.editorArea.open(fileDocument(app, undefined, new TextFileModel(EMPTY), 'Untitled.csv', false, TABLE_EDITOR));
					const path = await freePath(root, 'Untitled.csv');
					await writeText(path, EMPTY);
					app.project.notifyChanged([root]);
					await app.run('file.openPath', path, TABLE_EDITOR);
				}
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'tables.new', title: 'Table (CSV)', group: '3_types', order: 2 }]));
	}
};

import Database from '@lucide/svelte/icons/database';
import Table from '@lucide/svelte/icons/table-2';
import type { Application } from '#lib/app/application.svelte.ts';
import { isInsideArchive } from '#lib/app/archives.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, writeBytes, writeText } from '#lib/app/native-project.ts';
import { pickSavePath } from '#lib/app/native.ts';
import { basename, dirname, samePath } from '#lib/core/paths/paths.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { DatabaseModel } from './sql/database-model.svelte';

export const TABLE_EDITOR = 'tables.editor';
export const DATABASE_EDITOR = 'tables.database';
const DATABASES = ['sqlite', 'sqlite3', 'db', 'db3', 's3db', 'sl3', 'gpkg'];
const EMPTY = 'Column 1,Column 2,Column 3\n,,\n,,\n,,\n';

/** Each runs a worker, which has to end with its document. */
const databases = new Set<DatabaseModel>();

function databaseDocument(app: Application, path: string): DocumentInit {
	const existing = app.documents.all().find((d) => d.typeId === DATABASE_EDITOR && d.resource && samePath(d.resource, path));
	const document = () => app.documents.all().find((d) => d.model === model);
	const model: DatabaseModel = new DatabaseModel(() => document()?.resource ?? path);
	databases.add(model);
	model.onChange(() => {
		const d = document();
		if (!d || d.dirty === model.dirty) return;
		d.dirty = model.dirty;
		app.documents.notifyContentChanged(d);
	});
	return {
		typeId: DATABASE_EDITOR,
		title: basename(path),
		resource: path,
		singletonKey: existing?.singletonKey ?? `${DATABASE_EDITOR}:${path}`,
		model,
		checksFile: true,
		save: async (d) => {
			const target = d.resource ?? path;
			if (isInsideArchive(app, target)) throw new Error('Files in an archive cannot be changed. Extract it first.');
			if ((await model.save(target)) === 'changed') {
				const choice = await app.dialogs.confirm({
					title: `"${basename(target)}" was changed by something else`,
					message: 'Saving replaces what was changed there since you opened it.',
					buttons: [
						{ id: 'save', label: 'Replace It', kind: 'danger' },
						{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
					],
					cancelId: 'cancel'
				});
				if (choice !== 'save') throw new Error('Save cancelled');
				await model.save(target, true);
			}
		}
	};
}

/** Tables: CSV and TSV files as a grid to edit, sort, filter and chart; SQLite databases with their tables and SQL. */
export const tablesModule: ModuleDefinition = {
	id: 'tables',
	name: 'Tables',
	category: 'Editors',
	description: 'Opens CSV and TSV files as a table: edit, sort and filter, add rows and columns, and draw a chart of the selection. Opens SQLite databases too: browse and edit their tables, and run SQL.',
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
		subs.add(
			app.editors.register({
				typeId: DATABASE_EDITOR,
				label: 'Database',
				icon: Database,
				owner: id,
				component: () => import('./sql/DatabaseEditor.svelte'),
				files: { extensions: DATABASES, priority: 'default', open: async (path) => databaseDocument(app, path) },
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown })?.path;
						return typeof path === 'string' ? databaseDocument(app, path) : undefined;
					},
					losesChanges: () => true
				}
			})
		);
		subs.add(
			app.events.on('document:closed', () => {
				const held = new Set(app.documents.all().map((d) => d.model));
				for (const model of databases) {
					if (held.has(model)) continue;
					model.dispose();
					databases.delete(model);
				}
			})
		);
		subs.add(
			app.project.onDidChangeFiles((folders) => {
				for (const model of databases) if (folders.some((f) => samePath(f, dirname(model.path())))) void model.refresh();
			})
		);
		subs.add(
			app.commands.register({
				id: 'tables.newDatabase',
				title: 'New Database',
				category: 'File',
				icon: Database,
				owner: id,
				handler: async () => {
					const root = app.project.root;
					const path = root ? await freePath(root, 'Untitled.sqlite') : await pickSavePath({ title: 'New Database', defaultPath: 'Untitled.sqlite', filters: [{ name: 'SQLite database', extensions: ['sqlite', 'db'] }] });
					if (!path) return;
					await writeBytes(path, new Uint8Array());
					app.project.notifyChanged([dirname(path)]);
					await app.run('file.openPath', path);
				}
			})
		);
		subs.add(
			app.menus.registerItems([
				{ menu: 'file/new', command: 'tables.new', title: 'Table (CSV)', group: '3_types', order: 2 },
				{ menu: 'file/new', command: 'tables.newDatabase', title: 'Database (SQLite)', group: '3_types', order: 2.5 }
			])
		);
	}
};

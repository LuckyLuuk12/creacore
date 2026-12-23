import NotebookText from '@lucide/svelte/icons/notebook-text';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, writeText } from '#lib/app/native-project.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { emptyNotebook, writeNotebook } from './notebook';
import { closeSession } from './session.svelte';

export const NOTEBOOK_EDITOR = 'notebooks.editor';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'notebooks.python': string;
		'notebooks.confirmRun': boolean;
		'notebooks.lineNumbers': boolean;
	}
}

/** Jupyter notebooks: text, code and its results. Nothing in one runs by itself. */
export const notebooksModule: ModuleDefinition = {
	id: 'notebooks',
	name: 'Notebooks',
	category: 'Editors',
	description: 'Read and write Jupyter notebooks (.ipynb), and run their Python cells with the Python of this computer.',
	enabledByDefault: false,
	suggestFor: { files: ['ipynb'] },
	dependencies: ['text-files', 'markdown'],

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.settings.register([
				{ key: 'notebooks.confirmRun', type: 'boolean', default: true, title: 'Ask Before Running', description: 'Ask once for each notebook you open before its code runs.', category: 'Notebooks' },
				{ key: 'notebooks.python', type: 'string', default: '', title: 'Python', description: 'Path of the Python that runs cells. Empty finds one: a virtual environment beside the notebook, or the one of the computer.', category: 'Notebooks' },
				{ key: 'notebooks.lineNumbers', type: 'boolean', default: false, title: 'Line Numbers', description: 'Show line numbers in cells.', category: 'Notebooks' }
			])
		);
		subs.add(
			app.editors.register({
				typeId: NOTEBOOK_EDITOR,
				label: 'Notebook',
				icon: NotebookText,
				owner: id,
				component: () => import('./NotebookEditor.svelte'),
				files: { extensions: ['ipynb'], first: ['ipynb'], priority: 'default', open: (path) => textDocument(app, path, NOTEBOOK_EDITOR) },
				session: textSession(app, NOTEBOOK_EDITOR)
			})
		);
		subs.add(app.events.on('document:closed', ({ documentId }) => closeSession(documentId)));
		subs.add({ dispose: () => closeSession() });
		subs.add(
			app.commands.register({
				id: 'notebooks.new',
				title: 'New Notebook',
				category: 'File',
				icon: NotebookText,
				owner: id,
				handler: async () => {
					const text = writeNotebook(emptyNotebook(), { indent: 1, end: '\n' });
					const root = app.project.root;
					if (!root) return void app.editorArea.open(fileDocument(app, undefined, new TextFileModel(text), 'Notebook.ipynb', false, NOTEBOOK_EDITOR));
					const path = await freePath(root, 'Notebook.ipynb');
					await writeText(path, text);
					app.project.notifyChanged([root]);
					await app.run('file.openPath', path, NOTEBOOK_EDITOR);
				}
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'notebooks.new', title: 'Notebook', group: '3_types', order: 1.6 }]));
	}
};

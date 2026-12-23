import PenTool from '@lucide/svelte/icons/pen-tool';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, writeText } from '#lib/app/native-project.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';

export const VECTOR_EDITOR = 'vector.editor';
const EMPTY = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">\n</svg>\n';

/** Opens a drawing made by another module (a diagram, say) as a new file. */
export async function newDrawing(app: Application, text = EMPTY, name = 'Drawing.svg'): Promise<void> {
	const root = app.project.root;
	if (!root) return void app.editorArea.open(fileDocument(app, undefined, new TextFileModel(text), name, true, VECTOR_EDITOR));
	const path = await freePath(root, name);
	await writeText(path, text);
	app.project.notifyChanged([root]);
	await app.run('file.openPath', path, VECTOR_EDITOR);
}

/** Vector drawings: SVG files with shapes, paths and text to draw and change. */
export const vectorModule: ModuleDefinition = {
	id: 'vector',
	name: 'Vector Drawings',
	category: 'Graphics',
	description: 'Draw and edit SVG files: shapes, paths and their points, text, groups and colours, next to their source.',
	dependencies: ['text-files'],

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.editors.register({
				typeId: VECTOR_EDITOR,
				label: 'Vector Drawing',
				icon: PenTool,
				owner: id,
				component: () => import('./VectorEditor.svelte'),
				files: { extensions: ['svg'], first: ['svg'], priority: 'default', simpleMode: 'advanced', open: (path) => textDocument(app, path, VECTOR_EDITOR) },
				session: textSession(app, VECTOR_EDITOR)
			})
		);
		subs.add(app.commands.register({ id: 'vector.new', title: 'New Vector Drawing', category: 'File', icon: PenTool, owner: id, handler: () => newDrawing(app) }));
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'vector.new', title: 'Vector Drawing', group: '3_types', order: 4 }]));
	}
};

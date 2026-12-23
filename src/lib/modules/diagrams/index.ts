import Workflow from '@lucide/svelte/icons/workflow';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, writeText } from '#lib/app/native-project.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { TEMPLATES } from './templates';

const MERMAID = 'diagrams.mermaid';
const DRAWING = 'diagrams.drawing';

/** Diagrams: Mermaid drawn while you type, and those of draw.io and Excalidraw to look at. */
export const diagramsModule: ModuleDefinition = {
	id: 'diagrams',
	name: 'Diagrams',
	category: 'Editors',
	description: 'Write Mermaid diagrams (.mmd) and see them drawn as you type. Shows draw.io and Excalidraw diagrams, and makes a vector drawing of them to edit.',
	enabledByDefault: false,
	suggestFor: { files: ['mmd', 'mermaid', 'drawio', 'dio', 'excalidraw'] },
	dependencies: ['text-files', 'markdown'],

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.editors.register({
				typeId: MERMAID,
				label: 'Mermaid Diagram',
				icon: Workflow,
				owner: id,
				component: () => import('./MermaidEditor.svelte'),
				files: { extensions: ['mmd', 'mermaid'], first: ['mmd', 'mermaid'], priority: 'default', open: (path) => textDocument(app, path, MERMAID) },
				session: textSession(app, MERMAID)
			})
		);
		subs.add(
			app.editors.register({
				typeId: DRAWING,
				label: 'Diagram',
				icon: Workflow,
				owner: id,
				component: () => import('./DrawingViewer.svelte'),
				files: { extensions: ['drawio', 'dio', 'excalidraw'], first: ['drawio', 'dio', 'excalidraw'], priority: 'default', open: (path) => textDocument(app, path, DRAWING) },
				session: textSession(app, DRAWING)
			})
		);
		subs.add(
			app.commands.register({
				id: 'diagrams.new',
				title: 'New Diagram',
				category: 'File',
				icon: Workflow,
				owner: id,
				handler: async () => {
					const text = TEMPLATES[0]!.text;
					const root = app.project.root;
					if (!root) return void app.editorArea.open(fileDocument(app, undefined, new TextFileModel(text), 'Diagram.mmd', false, MERMAID));
					const path = await freePath(root, 'Diagram.mmd');
					await writeText(path, text);
					app.project.notifyChanged([root]);
					await app.run('file.openPath', path, MERMAID);
				}
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'diagrams.new', title: 'Diagram (Mermaid)', group: '3_types', order: 4.5 }]));
	}
};

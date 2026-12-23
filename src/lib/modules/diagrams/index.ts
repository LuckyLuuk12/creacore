import Workflow from '@lucide/svelte/icons/workflow';
import type { ModuleParts } from '#lib/app/module.ts';
import { freePath, writeText } from '#lib/app/native-project.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { TEMPLATES } from './templates';

const MERMAID = 'diagrams.mermaid';
const DRAWING = 'diagrams.drawing';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'diagrams.edit': boolean;
	}
}

/** Diagrams: Mermaid drawn while you type, and those of draw.io and Excalidraw. */
export const diagramsParts: ModuleParts = {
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
		subs.add(app.settings.register([{ key: 'diagrams.edit', title: 'Edit Diagrams Directly', description: 'Lets you change draw.io and Excalidraw files right after you open them. Off: they open to look at, and the pencil in the toolbar turns editing on.', category: 'Diagrams', type: 'boolean', default: true }]));
		const kinds = [
			{ command: 'diagrams.new', title: 'New Diagram', menu: 'Diagram (Mermaid)', file: 'Diagram.mmd', type: MERMAID, text: async () => TEMPLATES[0]!.text },
			{ command: 'diagrams.newDrawio', title: 'New draw.io Diagram', menu: 'Diagram (draw.io)', file: 'Diagram.drawio', type: DRAWING, text: async () => (await import('./drawio-edit')).EMPTY_DRAWIO },
			{ command: 'diagrams.newExcalidraw', title: 'New Excalidraw Drawing', menu: 'Drawing (Excalidraw)', file: 'Drawing.excalidraw', type: DRAWING, text: async () => (await import('./excalidraw-edit')).EMPTY_EXCALIDRAW }
		];
		for (const [i, kind] of kinds.entries()) {
			subs.add(
				app.commands.register({
					id: kind.command,
					title: kind.title,
					category: 'File',
					icon: Workflow,
					owner: id,
					handler: async () => {
						const text = await kind.text();
						const root = app.project.root;
						if (!root) return void app.editorArea.open(fileDocument(app, undefined, new TextFileModel(text), kind.file, false, kind.type));
						const path = await freePath(root, kind.file);
						await writeText(path, text);
						app.project.notifyChanged([root]);
						await app.run('file.openPath', path, kind.type);
					}
				})
			);
			subs.add(app.menus.registerItems([{ menu: 'file/new', command: kind.command, title: kind.menu, group: '3_types', order: 4.5 + i / 10 }]));
		}
	}
};

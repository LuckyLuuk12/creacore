import Box from '@lucide/svelte/icons/box';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, writeText } from '#lib/app/native-project.ts';
import { basename, extname, samePath } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { registerTextFileBar } from '#lib/modules/text-files/bars.svelte.ts';
import { writeBbmodel } from './format/bbmodel';
import { detectModel } from './format/detect';
import { emptyModel } from './format/types';
import { BlockModel } from './model.svelte';

export const MODEL_EDITOR = 'blockbench.model';

/** Models handed out; each is released once no open document holds it. */
const models = new Set<BlockModel>();

function modelDocument(app: Application, path: string): DocumentInit {
	const existing = app.documents.all().find((d) => d.resource && samePath(d.resource, path) && d.typeId === MODEL_EDITOR);
	const model = new BlockModel(path);
	models.add(model);
	model.onChange(() => {
		const document = app.documents.all().find((d) => d.model === model);
		if (document && document.dirty !== model.dirty) {
			document.dirty = model.dirty;
			app.documents.notifyContentChanged(document);
		}
	});
	return {
		typeId: MODEL_EDITOR,
		title: basename(path),
		resource: path,
		singletonKey: existing?.singletonKey ?? `${MODEL_EDITOR}:${path}`,
		model,
		save: async (document) => {
			if (!model.data) throw new Error('The model has not loaded');
			const warnings = await model.save(document.resource ?? path);
			document.dirty = model.dirty;
			app.documents.notifyContentChanged(document);
			if (warnings.length) app.notifications.warn(`Saved "${basename(model.path)}". ${warnings.join(' ')}`);
		}
	};
}

/** Creates an empty Blockbench project in the open folder and opens it. */
async function newModel(app: Application): Promise<void> {
	const root = app.project.root;
	if (!root) {
		app.notifications.warn('Open a folder first: the new model is saved in it');
		return;
	}
	const path = await freePath(root, 'model.bbmodel');
	const data = emptyModel('bbmodel');
	data.name = 'model';
	await writeText(path, `${writeBbmodel(data)}\n`);
	app.project.notifyChanged([root]);
	await app.run('file.openPath', path, MODEL_EDITOR);
}

/**
 * Blockbench models: `.bbmodel` projects and OptiFine entity models
 * (`.jem`, with `.jpm` parts) open in a 3D model editor; Java
 * block and item models and Bedrock geometry (JSON) open in it through
 * "Open as Blockbench Model". Opt in: turned off until the user enables it.
 */
export const blockbenchModule: ModuleDefinition = {
	id: 'blockbench',
	name: 'Blockbench Models',
	category: 'Editors',
	description: 'Edit Blockbench (.bbmodel), Minecraft Java block and item models, Bedrock geometry and OptiFine entity models (.jem, .jpm) in 3D: cubes, groups, textures, UV, animations, and export as an image or glTF.',
	enabledByDefault: false,
	suggestFor: { files: ['bbmodel'] },

	register(ctx) {
		const { app, subscriptions: subs } = ctx;
		subs.add(
			app.events.on('document:closed', () => {
				const held = new Set(app.documents.all().map((d) => d.model));
				for (const model of models) {
					if (held.has(model)) continue;
					model.dispose();
					models.delete(model);
				}
			})
		);
		subs.add(
			app.editors.register({
				typeId: MODEL_EDITOR,
				label: 'Blockbench Model',
				icon: Box,
				owner: ctx.id,
				component: () => import('./ModelEditor.svelte'),
				files: {
					extensions: ['bbmodel', 'jem', 'jpm'],
					priority: 'default',
					simpleMode: 'advanced',
					open: async (path) => modelDocument(app, path),
					// JSON files are offered, never opened here unasked.
					shared: { extensions: ['json'], matches: async () => false }
				},
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown })?.path;
						return typeof path === 'string' ? modelDocument(app, path) : undefined;
					},
					losesChanges: () => true
				}
			})
		);

		const activeModel = () => {
			const model = app.editorArea.activeDocument?.model;
			return model instanceof BlockModel ? model : undefined;
		};
		const keys = `activeEditorType == ${MODEL_EDITOR} && !inputFocus`;
		const open = (arg?: unknown) => {
			const path = typeof arg === 'string' ? (app.editorArea.documentOfView(arg)?.resource ?? arg) : app.editorArea.activeDocument?.resource;
			if (path) return app.run('file.openPath', path, MODEL_EDITOR);
		};
		for (const command of [
			{ id: 'blockbench.undo', title: 'Undo Model Edit', keybinding: 'Mod+Z', when: keys, handler: () => activeModel()?.undo() },
			{ id: 'blockbench.redo', title: 'Redo Model Edit', keybinding: ['Mod+Y', 'Mod+Shift+Z'], when: keys, handler: () => activeModel()?.redo() },
			{ id: 'blockbench.openAsModel', title: 'Open as Blockbench Model', when: '!simpleMode', handler: open },
			{ id: 'blockbench.newModel', title: 'New Blockbench Model', when: '!simpleMode', handler: () => newModel(app) }
		])
			subs.add(app.commands.register({ ...command, category: 'Blockbench', owner: ctx.id }));
		subs.add(
			app.menus.registerItems([
				{ menu: 'file/new', command: 'blockbench.newModel', title: 'Blockbench Model', group: '3_types', order: 6 },
				{ menu: 'explorer/context', command: 'blockbench.openAsModel', group: '2_open', order: 1, when: 'explorerIsFile && !explorerMulti && explorerExt == json' },
				{ menu: 'editor/tab/context', command: 'blockbench.openAsModel', group: '4_path', order: 0, when: `activeEditorExt == json && activeEditorType != ${MODEL_EDITOR}` }
			])
		);

		const LABELS = { bbmodel: 'a Blockbench project', java: 'a Minecraft Java model', bedrock: 'Bedrock geometry', optifine: 'an OptiFine entity model' };
		let last: { text: string; found: ReturnType<typeof detectModel> } | undefined;
		subs.add(
			registerTextFileBar({
				id: 'blockbench.openAsModel',
				icon: Box,
				extensions: ['json'],
				get message() {
					return `This file looks like ${last?.found ? LABELS[last.found] : 'a model'}.`;
				},
				action: 'Open as Blockbench Model',
				matches: (path, text) => {
					if (extname(path) !== 'json') return false;
					if (last?.text !== text) last = { text, found: detectModel(text) };
					return !!last.found;
				},
				run: (path) => open(path)
			})
		);
	}
};

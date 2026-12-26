import Brush from '@lucide/svelte/icons/paintbrush';
import WandSparkles from '@lucide/svelte/icons/wand-sparkles';
import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
import ImageIcon from '@lucide/svelte/icons/image';
import ScanText from '@lucide/svelte/icons/scan-text';
import ImageUpscale from '@lucide/svelte/icons/image-upscale';
import ImagePlus from '@lucide/svelte/icons/image-plus';
import { pickSavePath } from '#lib/app/native.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import Palette from '@lucide/svelte/icons/palette';
import LayersIcon from '@lucide/svelte/icons/layers';
import { freePath, readImage, writeImage } from '#lib/app/native-project.ts';
import { fnv1a } from '#lib/app/undo-history.ts';
import { basename, dirname, samePath } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { IMAGE_EXTENSIONS, ImageModel, type HistorySnapshot } from './image/image-model.svelte';
import { PaintState, paintState } from './paint-state.svelte';
import { COMPARE_EDITOR, registerCompare } from './compare/index';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'graphics.ocrLanguage': 'eng' | 'nld';
	}
}

export const IMAGE_EDITOR = 'graphics.image';
const HISTORY_KIND = 'image';

/** Image models handed out; each is released once no open document holds it. */
const models = new Set<ImageModel>();

function imageDocument(app: Application, path: string): DocumentInit {
	const existing = app.documents.all().find((d) => d.resource && samePath(d.resource, path));
	const model = new ImageModel(path);
	models.add(model);

	// The tab shows unsaved edits; the history is stored a moment after each change.
	const tracked = app.histories.track(path, HISTORY_KIND, () => model.serialize());
	model.onChange(() => {
		const document = app.documents.all().find((d) => d.model === model);
		if (document && document.dirty !== model.dirty) {
			document.dirty = model.dirty;
			app.documents.notifyContentChanged(document);
		}
		app.histories.changed(model.path, HISTORY_KIND);
	});
	(model as ImageModel & { untrack?: () => void }).untrack = () => tracked.dispose();

	// Undo steps from a closed tab or an earlier session come back once the file is read.
	void model.load().then(async () => {
		if (!model.loaded) return;
		if (model.simplified.length)
			app.notifications.notify({ severity: 'info', title: `"${basename(path)}" may look different`, message: `CreaCore does not apply everything in this Photoshop file: ${model.simplified.join(', ')}. The file itself is not changed; saving makes a PNG with the layers.`, source: 'Image' });
		const live = app.histories.take<HistorySnapshot>(path, HISTORY_KIND);
		if (live && model.adopt(live)) return;
		const stored = await app.histories.read(path, HISTORY_KIND);
		if (stored) await model.restore(stored).catch(() => false);
	});

	return {
		typeId: IMAGE_EDITOR,
		title: basename(path),
		resource: path,
		singletonKey: existing?.singletonKey ?? `image:${path}`,
		model,
		save: async (document) => {
			// Photoshop files, photos of phones and cameras, and drawings are only read: the image goes to a PNG.
			if (!model.writable && model.extension !== 'gif') {
				const saved = model.savePoint();
				if (!(await saveLayeredCopy(app, model))) throw new Error('Save cancelled');
				return saved();
			}
			if (!model.writable) throw new Error(`.${model.extension} images cannot be saved; convert the file to PNG first`);
			if (document.resource) model.path = document.resource;
			const saved = model.savePoint();
			await writeImage(model.path, await model.encodeFile());
			if (model.layered && !model.keepsLayers) mergedNotice(app, model);
			// The history is tied to the file as written.
			const written = await readImage(model.path);
			model.fileHash = `${fnv1a(new Uint8Array(written))}-${written.byteLength}`;
			model.bytes = written.byteLength;
			saved();
		}
	};
}

/**
 * Only PNG keeps layers. Saving another format writes the merged image; the
 * layers stay while the image is open, and a layered PNG copy keeps them.
 */
function mergedNotice(app: Application, model: ImageModel): void {
	const format = model.extension.toUpperCase();
	app.notifications.notify({
		severity: 'info',
		title: `Saved "${basename(model.path)}" as one merged image`,
		message: `${format} files cannot keep layers. The layers stay until you close the image; save a layered PNG copy to keep them.`,
		source: 'Image',
		actions: [{ label: 'Save Layered PNG Copy…', primary: true, run: () => void saveLayeredCopy(app, model) }]
	});
}

/** Writes the image with its layers to a PNG the user picks, and opens it. */
async function saveLayeredCopy(app: Application, model: ImageModel): Promise<boolean> {
	const name = `${basename(model.path).replace(/\.[^.]+$/, '')}.png`;
	const path = await pickSavePath({ title: 'Save Layered PNG Copy', defaultPath: model.untitled ? name : `${dirname(model.path)}/${name}`, filters: [{ name: 'PNG image', extensions: ['png'] }] });
	if (!path) return false;
	try {
		await writeImage(path, await model.encodeFile(true));
		app.project.notifyChanged([dirname(path)]);
		await app.run('file.openPath', path);
		return true;
	} catch (error) {
		app.reportError(error, 'Could not save the layered copy');
		return false;
	}
}

/** Size of a new image (pixels); resize it in the Properties panel. */
export const NEW_IMAGE_SIZE = { width: 1024, height: 1024 };
let untitledImages = 0;

/** A new transparent image with no file yet: Save asks where to put it. */
function untitledImageDocument(app: Application): DocumentInit {
	untitledImages++;
	const name = untitledImages === 1 ? 'Untitled.png' : `Untitled ${untitledImages}.png`;
	const model = new ImageModel(name);
	model.untitled = true;
	model.blank(NEW_IMAGE_SIZE.width, NEW_IMAGE_SIZE.height);
	models.add(model);
	model.onChange(() => {
		const document = app.documents.all().find((d) => d.model === model);
		if (document && document.dirty !== model.dirty) {
			document.dirty = model.dirty;
			app.documents.notifyContentChanged(document);
		}
	});
	return {
		typeId: IMAGE_EDITOR,
		title: name,
		model,
		save: async (document) => {
			if (!document.resource) {
				const path = await pickSavePath({ title: 'Save Image', defaultPath: name, filters: [{ name: 'PNG image', extensions: ['png'] }] });
				if (!path) throw new Error('Save cancelled');
				document.resource = path;
				document.title = basename(path);
				model.path = path;
				model.untitled = false;
			}
			const saved = model.savePoint();
			await writeImage(model.path, await model.encodeFile());
			saved();
			app.documents.notifyContentChanged(document);
		}
	};
}

/** PNG bytes of an empty transparent image. */
async function blankPng(width: number, height: number): Promise<Uint8Array> {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
	if (!blob) throw new Error('Could not create the image');
	return new Uint8Array(await blob.arrayBuffer());
}

/**
 * New transparent PNG: in the root of the open folder, otherwise untitled
 * until saved.
 */
async function newImage(app: Application): Promise<void> {
	const root = app.project.root;
	if (!root) {
		app.editorArea.open(untitledImageDocument(app));
		return;
	}
	const path = await freePath(root, 'Untitled.png');
	await writeImage(path, await blankPng(NEW_IMAGE_SIZE.width, NEW_IMAGE_SIZE.height));
	app.project.notifyChanged([root]);
	await app.run('file.openPath', path);
}

/**
 * Graphics module (spec §7.3, §8): the image editor (the default editor for
 * image files) with painting tools and layers, the Colours, Layers and
 * Properties panels, and image comparison. The 3D editor (Three.js) follows.
 */
export const graphicsModule: ModuleDefinition = {
	id: 'graphics',
	name: 'Graphics',
	category: 'Editors',
	description: 'Image editor with layers, brushes, fill, shapes, text, selections, effects, resizing and undo history; image comparison.',
	activationEvents: ['onWorkspace:graphics'],

	register(ctx) {
		const { app, subscriptions: subs } = ctx;
		const paint = new PaintState(app.storage, (error) => ctx.log.error('Paint settings failed', error));
		paintState.current = paint;
		void paint.load();
		subs.add({ dispose: () => void paint.flush() });

		// A closed image keeps its undo steps for the next time it opens.
		subs.add(
			app.events.on('document:closed', ({ documentId }) => {
				// A document moving to another window keeps its edits; that window restores them.
				const moving = app.isMoving(documentId);
				const held = new Set(app.documents.all().map((d) => d.model));
				for (const model of models) {
					if (held.has(model)) continue;
					models.delete(model);
					// Closing discards unsaved edits: store the history at the saved step, so they can be redone.
					if (!moving && model.savedIndex >= 0) model.goTo(model.savedIndex);
					const snapshot = model.untitled ? undefined : model.snapshot();
					if (snapshot) app.histories.keep(model.path, HISTORY_KIND, snapshot, () => model.serialize());
					(model as ImageModel & { untrack?: () => void }).untrack?.();
					model.dispose();
				}
			})
		);
		subs.add(
			app.editors.register({
				typeId: IMAGE_EDITOR,
				label: 'Image',
				icon: ImageIcon,
				owner: ctx.id,
				component: () => import('./image/ImageEditor.svelte'),
				files: { extensions: IMAGE_EXTENSIONS, priority: 'default', simpleMode: 'advanced', open: async (path) => imageDocument(app, path) },
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown })?.path;
						return typeof path === 'string' ? imageDocument(app, path) : undefined;
					},
					// Edits come back with the undo history, which belongs to a file and starts at its saved step.
					losesChanges: ({ resource, model }) => !resource || (model instanceof ImageModel && (model.savedIndex < 0 || !!model.floating))
				}
			})
		);
		subs.add(
			app.panels.register({
				id: 'graphics.colors',
				title: 'Colours',
				icon: Palette,
				defaultLocation: 'right',
				owner: ctx.id,
				component: () => import('./panels/ColorsPanel.svelte')
			})
		);
		subs.add(
			app.panels.register({
				id: 'graphics.properties',
				title: 'Properties',
				icon: SlidersHorizontal,
				defaultLocation: 'right',
				owner: ctx.id,
				component: () => import('./panels/PropertiesPanel.svelte')
			})
		);
		subs.add(
			app.panels.register({
				id: 'graphics.layers',
				title: 'Layers',
				icon: LayersIcon,
				defaultLocation: 'right',
				owner: ctx.id,
				component: () => import('./panels/LayersPanel.svelte')
			})
		);
		// Undo and redo wherever focus is (a panel, the options bar), not only on the canvas.
		const activeImage = () => {
			const model = app.editorArea.activeDocument?.model;
			// The Remove Background view has its own undo and keys.
			return model instanceof ImageModel && model.editable && !model.removingBackground ? model : undefined;
		};
		const imageKeys = `activeEditorType == ${IMAGE_EDITOR} && !inputFocus`;
		subs.add(
			app.commands.register({
				id: 'graphics.newImage',
				title: 'New Image',
				category: 'File',
				when: '!simpleMode',
				icon: ImagePlus,
				owner: ctx.id,
				handler: () => newImage(app)
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'graphics.newImage', title: 'Image', group: '3_types', order: 4 }]));
		subs.add(
			app.commands.register({
				id: 'graphics.newLayer',
				title: 'New Layer',
				category: 'Graphics',
				icon: LayersIcon,
				keybinding: 'Mod+Shift+L',
				when: imageKeys,
				owner: ctx.id,
				handler: () => activeImage()?.addLayer()
			})
		);
		subs.add(
			app.commands.register({
				id: 'graphics.mergeDown',
				title: 'Merge Layer Down',
				category: 'Graphics',
				keybinding: 'Mod+E',
				when: imageKeys,
				owner: ctx.id,
				handler: () => activeImage()?.mergeDown()
			})
		);
		subs.add(
			app.commands.register({
				id: 'graphics.flatten',
				title: 'Flatten Image',
				category: 'Graphics',
				when: `activeEditorType == ${IMAGE_EDITOR}`,
				owner: ctx.id,
				handler: () => activeImage()?.flatten()
			})
		);
		subs.add(
			app.commands.register({
				id: 'graphics.adjust',
				title: 'Adjust Light, Colour and Detail',
				category: 'Graphics',
				when: `activeEditorType == ${IMAGE_EDITOR}`,
				owner: ctx.id,
				handler: () => {
					const model = activeImage();
					if (model?.loaded && !model.adjusting) model.startAdjust();
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'graphics.selectSubject',
				title: 'Select Subject',
				category: 'Graphics',
				when: `activeEditorType == ${IMAGE_EDITOR}`,
				owner: ctx.id,
				handler: async () => {
					const model = activeImage();
					if (model?.loaded) await (await import('./image/magic/subject')).selectSubject(app, model);
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'graphics.removeBackground',
				title: 'Remove Background',
				category: 'Graphics',
				icon: WandSparkles,
				when: `activeEditorType == ${IMAGE_EDITOR}`,
				owner: ctx.id,
				handler: () => {
					const model = activeImage();
					if (model?.loaded) model.removingBackground = true;
				}
			})
		);
		subs.add(
			app.settings.register([
				{
					key: 'graphics.ocrLanguage',
					title: 'Language of Text in Pictures',
					description: 'Used by Read Text in the image editor and for scanned PDFs. English also reads most other languages without special letters.',
					category: 'Graphics',
					type: 'enum',
					default: 'eng',
					options: [
						{ value: 'eng', label: 'English' },
						{ value: 'nld', label: 'Dutch' }
					]
				}
			])
		);
		for (const [name, title, icon, run] of [
			['readText', 'Read Text in Picture', ScanText, 'readTextOf'],
			['enlarge', 'Enlarge Picture (2×)', ImageUpscale, 'upscale']
		] as const)
			subs.add(
				app.commands.register({
					id: `graphics.${name}`,
					title,
					category: 'Graphics',
					icon,
					when: `activeEditorType == ${IMAGE_EDITOR}`,
					owner: ctx.id,
					handler: async () => {
						const model = activeImage();
						if (model?.loaded) await (await import('./image/ai/actions'))[run](app, model);
					}
				})
			);
		subs.add(
			app.commands.register({
				id: 'graphics.undo',
				title: 'Undo Image Edit',
				category: 'Graphics',
				keybinding: 'Mod+Z',
				when: imageKeys,
				owner: ctx.id,
				handler: () => activeImage()?.undo()
			})
		);
		subs.add(
			app.commands.register({
				id: 'graphics.redo',
				title: 'Redo Image Edit',
				category: 'Graphics',
				keybinding: ['Mod+Y', 'Mod+Shift+Z'],
				when: imageKeys,
				owner: ctx.id,
				handler: () => activeImage()?.redo()
			})
		);
		subs.add(
			app.workspaces.register({
				id: 'graphics',
				label: 'Graphics',
				description: 'Image editing; shown automatically while an image is active',
				icon: Brush,
				order: 10,
				owner: ctx.id,
				editorTypes: [IMAGE_EDITOR, COMPARE_EDITOR],
				layout: {
					left: { size: 260, groups: [{ panels: ['explorer.panel', 'git.panel', 'workbench.openEditors'] }] },
					right: { size: 280, groups: [{ panels: ['graphics.colors'] }, { panels: ['graphics.layers', 'graphics.properties'] }] },
					bottom: { size: 220, collapsed: true, groups: [{ panels: ['terminal.panel', 'workbench.output', 'workbench.notifications'] }] }
				}
			})
		);
		registerCompare(ctx);
	},

	activate(ctx) {
		ctx.log.info('Graphics module activated');
	}
};

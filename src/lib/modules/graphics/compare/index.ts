import GitCompare from '@lucide/svelte/icons/git-compare';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleContext } from '#lib/app/module.ts';
import { listFiles } from '#lib/app/native-project.ts';
import { basename, dirname, join } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { IMAGE_EXTENSIONS } from '../image/image-model.svelte';
import { CompareModel, fileSource, type CompareSource } from './compare-model.svelte';

export const COMPARE_EDITOR = 'graphics.compare';

const isImage = (path: string) => IMAGE_EXTENSIONS.includes(path.slice(path.lastIndexOf('.') + 1).toLowerCase());

/** Opens a comparison of two images (files, or other sources such as a git revision). */
export function compareDocument(left: CompareSource, right: CompareSource): DocumentInit {
	return {
		typeId: COMPARE_EDITOR,
		title: `${left.label} ↔ ${right.label}`,
		singletonKey: `compare:${left.detail ?? left.label}|${right.detail ?? right.label}`,
		model: new CompareModel(left, right)
	};
}

async function pickImage(app: Application, except: string): Promise<string | undefined> {
	const root = app.project.root;
	if (!root) {
		app.notifications.info('Open a folder to pick an image to compare with');
		return undefined;
	}
	const { files } = await listFiles(root, { exclude: app.settings.get('search.exclude' as never) ?? [] });
	const images = files.filter(isImage).map((rel) => join(root, rel)).filter((p) => p !== except);
	// Files with the same name come first (another version of the same asset).
	const name = basename(except).toLowerCase();
	images.sort((a, b) => Number(basename(b).toLowerCase() === name) - Number(basename(a).toLowerCase() === name));
	const pick = await app.quickInput.show({
		placeholder: `Compare ${basename(except)} with…`,
		items: images.map((path) => ({ id: path, label: basename(path), description: app.project.relative(dirname(path)), fileIcon: basename(path) }))
	});
	return pick?.id;
}

/** Image comparison: an editor type and the Compare Images commands. */
export function registerCompare(ctx: ModuleContext): void {
	const { app, subscriptions: subs } = ctx;
	subs.add(
		app.editors.register({
			typeId: COMPARE_EDITOR,
			label: 'Image Comparison',
			icon: GitCompare,
			owner: ctx.id,
			component: () => import('./CompareEditor.svelte'),
			session: {
				save: (document) => {
					const m = document.model as CompareModel;
					return m.left.path && m.right.path ? { a: m.left.path, b: m.right.path } : undefined;
				},
				restore: (state) => {
					const { a, b } = (state ?? {}) as { a?: unknown; b?: unknown };
					return typeof a === 'string' && typeof b === 'string' ? compareDocument(fileSource(a), fileSource(b)) : undefined;
				}
			}
		})
	);

	const open = (left: CompareSource, right: CompareSource) => app.editorArea.open(compareDocument(left, right));

	subs.add(
		app.commands.register({
			id: 'graphics.compareImages',
			title: 'Compare Images',
			category: 'Graphics',
			icon: GitCompare,
			owner: ctx.id,
			handler: async (path?: unknown, paths?: unknown) => {
				const list = (Array.isArray(paths) && paths.length ? paths : typeof path === 'string' ? [path] : []).filter((p): p is string => typeof p === 'string');
				if (list.length >= 2) return open(fileSource(list[0]!), fileSource(list[1]!));
				const first = list[0] ?? app.editorArea.activeDocument?.resource;
				if (!first || !isImage(first)) return app.notifications.info('Select two images in the explorer, or open an image first');
				const other = await pickImage(app, first);
				if (other) open(fileSource(first), fileSource(other));
			}
		})
	);
	subs.add(
		app.commands.register({
			id: 'graphics.compareWith',
			title: 'Compare with Another Image…',
			category: 'Graphics',
			icon: GitCompare,
			owner: ctx.id,
			handler: async (path?: unknown) => {
				const first = typeof path === 'string' ? (app.editorArea.documentOfView(path)?.resource ?? path) : app.editorArea.activeDocument?.resource;
				if (!first || !isImage(first)) return app.notifications.info('Open an image first');
				const other = await pickImage(app, first);
				if (other) open(fileSource(first), fileSource(other));
			}
		})
	);
	subs.add(
		app.menus.registerItems([
			{ menu: 'explorer/context', command: 'graphics.compareImages', group: '2_open', order: 4, when: 'explorerSelectionCount == 2 && explorerSelectionEditor == graphics.image' },
			{ menu: 'explorer/context', command: 'graphics.compareWith', group: '2_open', order: 5, when: 'explorerSelectionCount == 1 && explorerSelectionEditor == graphics.image' },
			{ menu: 'editor/tab/context', command: 'graphics.compareWith', group: '4_path', order: 2, when: 'activeEditorType == graphics.image' }
		])
	);
}

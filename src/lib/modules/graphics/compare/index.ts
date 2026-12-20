import GitCompare from '@lucide/svelte/icons/git-compare';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleContext } from '#lib/app/module.ts';
import { listFiles } from '#lib/app/native-project.ts';
import { fuzzyMatch } from '#lib/core/search/fuzzy.ts';
import { getFileIndex } from '#lib/modules/workbench/palette.ts';
import { basename, join } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { IMAGE_EXTENSIONS } from '../image/image-model.svelte';
import { CompareModel, fileSource, type CompareSource } from './compare-model.svelte';

export const COMPARE_EDITOR = 'graphics.compare';
const IMAGE_EDITOR = 'graphics.image';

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

const MAX_PICKS = 100;

/** Project-relative image paths: Quick Open's cached list, or a one-off listing without it. */
async function projectImages(app: Application, root: string): Promise<{ files: string[] | undefined; index: ReturnType<typeof getFileIndex> }> {
	const index = getFileIndex();
	if (index) return { files: index.get(), index };
	const exclude = [...(app.settings.get('explorer.exclude' as never) ?? []), ...(app.settings.get('search.exclude' as never) ?? [])];
	const { files } = await listFiles(root, { exclude, root });
	return { files, index: undefined };
}

/**
 * Picks an image to compare with: fuzzy on the file name (or the path when
 * the query has a slash), case-insensitive, best 100 shown. Files with the
 * same name come first, since they are usually another version of the asset.
 */
async function pickImage(app: Application, except: string): Promise<string | undefined> {
	const root = app.project.root;
	if (!root) {
		app.notifications.info('Open a folder to pick an image to compare with');
		return undefined;
	}
	const { files: listed, index } = await projectImages(app, root);
	const exceptRel = app.project.relative(except);
	const name = basename(except).toLowerCase();
	let cached: { source: string[]; images: string[] } | undefined;
	const images = (): string[] | undefined => {
		const source = index ? index.files : listed;
		if (!source) return undefined;
		if (cached?.source !== source) cached = { source, images: source.filter((f) => isImage(f) && f !== exceptRel) };
		return cached.images;
	};
	const item = (rel: string) => {
		const slash = rel.lastIndexOf('/');
		return { id: join(root, rel), label: rel.slice(slash + 1), description: slash < 0 ? undefined : rel.slice(0, slash), fileIcon: rel };
	};
	const pick = await app.quickInput.show({
		placeholder: `Compare ${basename(except)} with… (type a name, or a path with /)`,
		keepOrder: true,
		items: (value: string) => {
			index?.get();
			const all = images();
			if (!all) return { items: [], query: '', emptyMessage: 'Listing project files…' };
			const q = value.trim().replace(/\\/g, '/');
			if (!q) {
				const same = all.filter((f) => basename(f).toLowerCase() === name);
				const rest = all.filter((f) => basename(f).toLowerCase() !== name).slice(0, MAX_PICKS - same.length);
				return { items: [...same, ...rest].slice(0, MAX_PICKS).map(item), query: '' };
			}
			const byPath = q.includes('/');
			const scored: { rel: string; score: number }[] = [];
			for (const rel of all) {
				const match = fuzzyMatch(q, byPath ? rel : basename(rel)) ?? (byPath ? null : fuzzyMatch(q, rel));
				if (!match) continue;
				const sameName = basename(rel).toLowerCase() === name ? 50 : 0;
				scored.push({ rel, score: match.score + sameName - rel.length * 0.01 });
			}
			scored.sort((a, b) => b.score - a.score);
			return { items: scored.slice(0, MAX_PICKS).map(({ rel }) => item(rel)), query: '', emptyMessage: 'No matching images' };
		}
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

	// Dropping an image tab onto another image (its tab or its editor) compares them; Shift moves the tab as usual.
	subs.add(
		app.editorArea.addDropHandler(({ sourceViewId, targetViewId, shiftKey }) => {
			if (shiftKey) return false;
			const a = app.editorArea.documentOfView(sourceViewId);
			const b = app.editorArea.documentOfView(targetViewId);
			if (a?.typeId !== IMAGE_EDITOR || b?.typeId !== IMAGE_EDITOR || !a.resource || !b.resource || a.id === b.id) return false;
			open(fileSource(b.resource), fileSource(a.resource));
			return true;
		})
	);

	subs.add(
		app.commands.register({
			id: 'graphics.compareImages',
			title: 'Compare Images',
			category: 'Graphics',
			when: '!simpleMode',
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
			when: '!simpleMode',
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

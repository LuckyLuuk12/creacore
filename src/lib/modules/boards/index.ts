import Shapes from '@lucide/svelte/icons/shapes';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, writeText } from '#lib/app/native-project.ts';
import { basename, isUnder, relative } from '#lib/core/paths/paths.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { boardOf } from './board-model.svelte';
import { EMPTY_BOARD, renameFile, writeBoard } from './canvas';

export const BOARD_EDITOR = 'boards.editor';

/** Boards: an endless canvas of notes, pictures, video, models and links, in the open JSON Canvas format. */
export const boardsModule: ModuleDefinition = {
	id: 'boards',
	name: 'Boards',
	category: 'Editors',
	description: 'An endless canvas for notes, pictures, video, 3D models and links, with lines between them. Opens and saves the .canvas files of Obsidian.',
	dependencies: ['text-files'],

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		subs.add(
			app.editors.register({
				typeId: BOARD_EDITOR,
				label: 'Board',
				icon: Shapes,
				owner: id,
				component: () => import('./BoardEditor.svelte'),
				files: { extensions: ['canvas'], priority: 'default', open: (path) => textDocument(app, path, BOARD_EDITOR) },
				session: textSession(app, BOARD_EDITOR)
			})
		);

		const create = async (): Promise<void> => {
			const text = writeBoard(EMPTY_BOARD);
			const root = app.project.root;
			if (!root) return void app.editorArea.open(fileDocument(app, undefined, new TextFileModel(text), 'Untitled.canvas', false, BOARD_EDITOR));
			const path = await freePath(root, 'Untitled.canvas');
			await writeText(path, text);
			app.project.notifyChanged([root]);
			await app.run('file.openPath', path, BOARD_EDITOR);
		};
		const openBoards = () => app.documents.all().filter((d) => d.typeId === BOARD_EDITOR);
		subs.add(app.commands.register({ id: 'boards.new', title: 'New Board', category: 'File', icon: Shapes, owner: id, handler: create }));
		subs.add(
			app.commands.register({
				id: 'boards.add',
				title: 'Add to Board',
				category: 'File',
				icon: Shapes,
				owner: id,
				handler: async (target?: unknown, selected?: unknown) => {
					// From the explorer: a path and all selected paths; from a tab: its view.
					const from = typeof target === 'string' ? (app.editorArea.documentOfView(target)?.resource ?? target) : app.editorArea.activeDocument?.resource;
					const paths = Array.isArray(selected) && selected.length ? (selected as string[]) : from ? [from] : [];
					if (!paths.length) return void app.notifications.info('Open or select a file to add');
					const boards = openBoards().filter((d) => d.resource && !paths.includes(d.resource));
					let document = boards.length === 1 ? boards[0] : undefined;
					if (boards.length > 1) {
						const picked = await app.quickInput.show({
							placeholder: 'Add to which board?',
							items: boards.map((d) => ({ id: d.id, label: d.title, description: app.project.relative(d.resource!), icon: Shapes }))
						});
						if (!picked) return;
						document = boards.find((d) => d.id === picked.id);
					}
					if (!document) {
						const before = new Set(openBoards());
						await create();
						document = openBoards().find((d) => !before.has(d));
					}
					if (!document) return;
					const model = boardOf(app, document);
					model.sync();
					await model.addFiles(paths);
					app.notifications.info(paths.length === 1 ? `Added "${basename(paths[0]!)}" to ${document.title}` : `Added ${paths.length} files to ${document.title}`);
				}
			})
		);
		subs.add(
			app.menus.registerItems([
				{ menu: 'file/new', command: 'boards.new', title: 'Board', group: '3_types', order: 3 },
				{ menu: 'explorer/context', command: 'boards.add', group: '2_open', order: 8, when: 'explorerIsFile && !explorerInArchive' },
				{ menu: 'editor/tab/context', command: 'boards.add', group: '4_path', order: 4, when: `activeEditorHasPath && activeEditorType != ${BOARD_EDITOR}` }
			])
		);
		// Open boards follow files that are renamed or moved.
		subs.add(
			app.files.onDidRename(({ from, to }) => {
				for (const document of openBoards()) {
					const model = boardOf(app, document);
					const { root } = model;
					if (!root || !isUnder(from, root) || !isUnder(to, root)) continue;
					const name = (path: string) => (relative(root, path) ?? '').replace(/\\/g, '/');
					model.apply(renameFile(model.board, name(from), name(to)));
				}
			})
		);
	}
};

import FilePlus from '@lucide/svelte/icons/file-plus';
import NotebookPen from '@lucide/svelte/icons/notebook-pen';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ScratchModel } from './model.svelte';

export const SCRATCH_TYPE = 'scratch.text';

let counter = 0;

/**
 * Scratch buffers: unsaved plain-text documents.
 *
 * This deliberately small editor exists to exercise the editor
 * infrastructure (tabs, dirty state, duplicate views sharing one model,
 * split groups, session restore of unsaved content) before real editors
 * arrive. It is not the future Documents/Notes module.
 */
export const scratchModule: ModuleDefinition = {
	id: 'scratch',
	name: 'Scratch Buffers',
	category: 'Editors',
	description: 'Plain-text scratch buffers used to exercise the editor infrastructure.',

	register(ctx) {
		const { app, subscriptions: subs } = ctx;

		subs.add(
			app.editors.register({
				typeId: SCRATCH_TYPE,
				label: 'Scratch',
				icon: NotebookPen,
				owner: ctx.id,
				supportsDuplicate: true,
				component: () => import('./ScratchEditor.svelte'),
				session: {
					save: (document) => ({
						text: (document.model as ScratchModel).text,
						dirty: document.dirty,
						title: document.title
					}),
					restore: (state) => {
						const s = state as { text?: unknown; dirty?: unknown; title?: unknown };
						if (typeof s?.text !== 'string') return undefined;
						const title = typeof s.title === 'string' ? s.title : `Scratch ${++counter}`;
						const n = Number(/^Scratch (\d+)$/.exec(title)?.[1]);
						if (n > counter) counter = n;
						return {
							typeId: SCRATCH_TYPE,
							title,
							model: new ScratchModel(s.text),
							dirty: s.dirty === true
						};
					}
				}
			})
		);

		// Declared without a handler: executing it activates the module first.
		subs.add(
			app.commands.register({
				id: 'scratch.new',
				title: 'New Scratch Buffer',
				category: 'File',
				icon: FilePlus,
				keybinding: 'Mod+N',
				owner: ctx.id
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'scratch.new', title: 'Scratch Buffer', group: '3_types', order: 2 }]));
	},

	activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		subs.add(
			app.commands.setHandler('scratch.new', () => {
				counter++;
				app.editorArea.open({ typeId: SCRATCH_TYPE, title: `Scratch ${counter}`, model: new ScratchModel() });
			})
		);
	}
};

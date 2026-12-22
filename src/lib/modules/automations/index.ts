import Workflow from '@lucide/svelte/icons/workflow';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, listFiles, writeText } from '#lib/app/native-project.ts';
import { basename, join } from '#lib/core/paths/paths.ts';
import { explorerState } from '#lib/modules/explorer/state.svelte.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { EMPTY_AUTOMATION, writeAutomation } from './automation';
import { inputsOf } from './inputs.svelte';

export const AUTOMATION_EDITOR = 'automations.editor';

/** Automations: the same steps (resize, convert, rename, move) for many files. */
export const automationsModule: ModuleDefinition = {
	id: 'automations',
	name: 'Automations',
	category: 'Tools',
	description: 'Resize, convert, rename and move many files with steps you save once and use again. Every result is shown before it is made.',
	enabledByDefault: false,
	suggestFor: { files: ['automation'] },
	dependencies: ['text-files'],

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.editors.register({
				typeId: AUTOMATION_EDITOR,
				label: 'Automation',
				icon: Workflow,
				owner: id,
				component: () => import('./AutomationEditor.svelte'),
				files: { extensions: ['automation'], priority: 'default', open: (path) => textDocument(app, path, AUTOMATION_EDITOR) },
				session: textSession(app, AUTOMATION_EDITOR)
			})
		);

		/** Opens a new automation and gives its document. */
		const create = async () => {
			const text = writeAutomation(EMPTY_AUTOMATION);
			const root = app.project.root;
			const before = new Set(app.documents.all());
			if (!root) app.editorArea.open(fileDocument(app, undefined, new TextFileModel(text), 'Untitled.automation', false, AUTOMATION_EDITOR));
			else {
				const path = await freePath(root, 'Untitled.automation');
				await writeText(path, text);
				app.project.notifyChanged([root]);
				await app.run('file.openPath', path, AUTOMATION_EDITOR);
			}
			return app.documents.all().find((d) => !before.has(d) && d.typeId === AUTOMATION_EDITOR);
		};
		subs.add(app.commands.register({ id: 'automations.new', title: 'New Automation', category: 'File', icon: Workflow, owner: id, handler: () => void create() }));
		subs.add(
			app.commands.register({
				id: 'automations.run',
				title: 'Automate Files…',
				category: 'File',
				icon: Workflow,
				owner: id,
				handler: async (target?: unknown, selected?: unknown) => {
					const chosen = Array.isArray(selected) && selected.length ? (selected as string[]) : typeof target === 'string' ? [target] : (explorerState.model?.selectedPaths() ?? []);
					const paths = chosen.filter((p) => !p.toLowerCase().endsWith('.automation'));
					if (!paths.length) return void app.notifications.info('Select the files first', 'Select files or a folder in the explorer, then choose Automate Files.');
					const open = app.documents.all().filter((d) => d.typeId === AUTOMATION_EDITOR);
					const { root } = app.project;
					const found = root ? (await listFiles(root).catch(() => ({ files: [] as string[] }))).files.filter((f) => f.toLowerCase().endsWith('.automation')).map((f) => join(root, ...f.split('/'))) : [];
					const files = found.filter((f) => !open.some((d) => d.resource === f));
					let document = undefined as (typeof open)[number] | undefined;
					if (open.length || files.length) {
						const picked = await app.quickInput.show({
							placeholder: 'Use which automation?',
							items: [
								{ id: 'new', label: 'New Automation', description: '', icon: Workflow },
								...open.map((d) => ({ id: `d:${d.id}`, label: d.title, description: 'Open', icon: Workflow })),
								...files.map((f) => ({ id: `f:${f}`, label: basename(f), description: app.project.relative(f), icon: Workflow }))
							]
						});
						if (!picked) return;
						if (picked.id.startsWith('d:')) document = open.find((d) => d.id === picked.id.slice(2));
						else if (picked.id.startsWith('f:')) {
							await app.run('file.openPath', picked.id.slice(2), AUTOMATION_EDITOR);
							document = app.documents.all().find((d) => d.resource === picked.id.slice(2) && d.typeId === AUTOMATION_EDITOR);
						}
						const view = app.editorArea.viewIds.find((v) => app.editorArea.documentOfView(v) === document);
						if (view) app.editorArea.activate(view);
					}
					document ??= await create();
					if (document) await inputsOf(document).add(paths);
				}
			})
		);
		subs.add(
			app.menus.registerItems([
				{ menu: 'file/new', command: 'automations.new', title: 'Automation', group: '3_types', order: 10 },
				{ menu: 'explorer/context', command: 'automations.run', title: 'Automate…', group: '5_tools', order: 3, when: 'explorerItem && !explorerInArchive' }
			])
		);
	}
};

import Braces from '@lucide/svelte/icons/braces';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { listDir, readText } from '#lib/app/native-project.ts';
import { join } from '#lib/core/paths/paths.ts';
import { insertSnippet, registerLanguageFeatures } from '#lib/modules/text-files/code/intelligence.svelte.ts';
import { activeCodeView } from '#lib/modules/text-files/code/views.ts';
import { bodyFrom, cleanJson, fits, parseSnippets, toStored, withOwnNames, type Snippet } from './snippets';
import { projectSnippets } from './state.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'snippets.user': Record<string, unknown>;
	}
}

export const SNIPPETS_EDITOR = 'snippets.editor';
const KIND_SNIPPET = 14;

async function loadProject(app: Application): Promise<void> {
	const { root } = app.project;
	const files = root ? (await listDir(join(root, '.vscode'), { showHidden: true }).catch(() => [])).filter((f) => !f.isDir && f.name.endsWith('.code-snippets')) : [];
	const lists = await Promise.all(files.map(async (f) => parseSnippets(JSON.parse(cleanJson(await readText(f.path))))).map((p) => p.catch(() => [])));
	if (app.project.root === root) projectSnippets.list = lists.flat();
}

/** Pieces of code that appear while typing. */
export const snippetsModule: ModuleDefinition = {
	id: 'snippets',
	name: 'Snippets',
	category: 'Editors',
	description: 'Your own pieces of code: type a short text in the code editor and pick the snippet. Also reads the snippets in .vscode of a project.',
	enabledByDefault: false,
	suggestFor: { files: ['code-snippets'] },
	dependencies: ['text-files'],

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.settings.register([
				{ key: 'snippets.user', title: 'My Snippets', description: 'In the format of VS Code snippet files. "Edit Snippets" shows them as a form.', category: 'Snippets', type: 'json', default: {} }
			])
		);
		const all = (path: string): Snippet[] => [...parseSnippets(app.settings.get('snippets.user')), ...projectSnippets.list].filter((s) => fits(s, path));
		subs.add(
			registerLanguageFeatures({
				id: 'snippets',
				handles: (path) => all(path).length > 0,
				// The shown text is code, not markup.
				renderMarkdown: (text) => {
					const pre = document.createElement('pre');
					pre.textContent = text;
					return pre.outerHTML;
				},
				completion: async (path) => ({
					items: all(path).map((s) => ({ label: s.prefix, kind: KIND_SNIPPET, detail: s.description ?? s.name, documentation: s.body, insertText: s.body, snippet: true }))
				})
			})
		);
		void loadProject(app);
		subs.add(app.project.onDidChange(() => void loadProject(app)));
		subs.add(app.project.onDidChangeFiles((folders) => void (folders.some((f) => /[\\/]\.vscode$/.test(f)) && loadProject(app))));

		const snippetsDocument = () => ({ typeId: SNIPPETS_EDITOR, title: 'Snippets', singletonKey: SNIPPETS_EDITOR, model: {} as { selected?: string } });
		subs.add(
			app.editors.register({
				typeId: SNIPPETS_EDITOR,
				label: 'Snippets',
				icon: Braces,
				owner: id,
				component: () => import('./SnippetsEditor.svelte'),
				session: { save: () => ({}), restore: snippetsDocument }
			})
		);
		subs.add(app.commands.register({ id: 'snippets.edit', title: 'Edit Snippets', category: 'Preferences', icon: Braces, owner: id, handler: () => void app.editorArea.open(snippetsDocument()) }));
		subs.add(
			app.commands.register({
				id: 'snippets.insert',
				title: 'Insert Snippet…',
				category: 'Edit',
				owner: id,
				handler: async () => {
					const view = activeCodeView(app);
					const path = app.editorArea.activeDocument?.resource ?? app.editorArea.activeDocument?.title ?? '';
					if (!view) return void app.notifications.info('Open a text file first');
					const list = all(path);
					if (!list.length) return app.run('snippets.edit');
					const picked = await app.quickInput.show({ placeholder: 'Snippet to insert', items: list.map((s, i) => ({ id: String(i), label: s.name, description: s.prefix, detail: s.description })) });
					if (picked) insertSnippet(view, list[Number(picked.id)]!.body, path);
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'snippets.fromSelection',
				title: 'New Snippet from Selection…',
				category: 'Edit',
				owner: id,
				handler: async () => {
					const view = activeCodeView(app);
					const range = view?.state.selection.main;
					if (!view || !range || range.empty) return void app.notifications.info('Select some code first');
					const body = bodyFrom(view.state.sliceDoc(range.from, range.to));
					const known = withOwnNames(parseSnippets(app.settings.get('snippets.user')));
					const prefix = await app.dialogs.prompt({ title: 'New Snippet', message: 'The short text you type to get this code.', okLabel: 'Create', validate: (v) => (/^[\w$@-]+$/.test(v.trim()) ? (known.some((s) => s.name === v.trim()) ? 'There is a snippet with this name already' : undefined) : 'Use letters, digits, - and _ only') });
					if (!prefix) return;
					const ext = /\.([^./\\]+)$/.exec(app.editorArea.activeDocument?.resource ?? '')?.[1];
					app.settings.set('snippets.user', toStored([...known, { name: prefix.trim(), prefix: prefix.trim(), body, ...(ext ? { scope: ext } : {}) }]));
					app.editorArea.open(snippetsDocument());
				}
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'editor/context', command: 'snippets.insert', group: '3_snippets', order: 1 }, { menu: 'editor/context', command: 'snippets.fromSelection', group: '3_snippets', order: 2 }]));
	}
};

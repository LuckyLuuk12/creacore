import Send from '@lucide/svelte/icons/send';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { freePath, writeText } from '#lib/app/native-project.ts';
import { fileDocument, textDocument, textSession } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { httpEditors } from './state';

export const HTTP_EDITOR = 'apiClient.http';
const EXAMPLE = '@host = https://example.com\n\n### First request\nGET {{host}}\nAccept: text/html\n';

/** Sends the requests written in `.http` files. A browser blocks most of them, so this is for the desktop app. */
export const apiClientModule: ModuleDefinition = {
	id: 'api-client',
	name: 'API Client',
	desktopOnly: true,
	category: 'Tools',
	description: 'Write HTTP requests in .http files, send them and read the answers.',
	enabledByDefault: false,
	suggestFor: { files: ['http', 'rest'] },
	dependencies: ['text-files'],

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.editors.register({
				typeId: HTTP_EDITOR,
				label: 'API Client',
				icon: Send,
				owner: id,
				component: () => import('./HttpEditor.svelte'),
				files: { extensions: ['http', 'rest'], priority: 'default', open: (path) => textDocument(app, path, HTTP_EDITOR) },
				session: textSession(app, HTTP_EDITOR)
			})
		);
		subs.add(
			app.commands.register({
				id: 'apiClient.send',
				title: 'Send Request at the Cursor',
				category: 'API Client',
				icon: Send,
				keybinding: 'Mod+Enter',
				when: `activeEditorType == ${HTTP_EDITOR}`,
				owner: id,
				handler: () => httpEditors.get(app.editorArea.activeViewId ?? '')?.()
			})
		);
		subs.add(
			app.commands.register({
				id: 'apiClient.new',
				title: 'New HTTP Requests',
				category: 'File',
				icon: Send,
				owner: id,
				handler: async () => {
					const root = app.project.root;
					if (!root) return void app.editorArea.open(fileDocument(app, undefined, new TextFileModel(EXAMPLE), 'Untitled.http', false, HTTP_EDITOR));
					const path = await freePath(root, 'requests.http');
					await writeText(path, EXAMPLE);
					app.project.notifyChanged([root]);
					await app.run('file.openPath', path, HTTP_EDITOR);
				}
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'apiClient.new', title: 'HTTP Requests', group: '3_types', order: 9 }]));
	}
};

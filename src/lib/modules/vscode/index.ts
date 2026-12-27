import Blocks from '@lucide/svelte/icons/blocks';
import GitCompare from '@lucide/svelte/icons/git-compare';
import type { ModuleParts } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { toDisposable } from '#lib/core/lifecycle/disposable.ts';
import { extensionHost } from './state.svelte';
import { customSession, type CustomEditorModel } from './custom-editor.svelte';
import { CUSTOM_EDITOR, DIFF_EDITOR, WEBVIEW_EDITOR } from './host/webview-type';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		/** Values of settings the extensions declare, by their full key. */
		'vscode.settings': Record<string, unknown>;
		/** Installed extensions the user turned off, by id. */
		'vscode.disabledExtensions': string[];
		/** The node executable for Node.js extensions; empty: the newest found. */
		'vscode.nodePath': string;
		/** Ask before Node.js extensions work with a folder. */
		'vscode.askTrust': boolean;
		/** Folders they may work with, everything in them included. */
		'vscode.trustedFolders': string[];
		/** When the highlighting of extensions is used. */
		'vscode.grammars': 'better' | 'always' | 'off';
		/** When files open in an extension's editor by themselves. */
		'vscode.customEditors': 'missing' | 'always' | 'manual';
	}
}

export const EXTENSIONS_PANEL = 'vscode.extensions';
export const EXTENSION_DETAILS = 'vscode.extensionDetails';

/** Model of the details editor: which Open VSX extension it shows. */
export interface ExtensionDetailsModel {
	namespace: string;
	name: string;
	/** Tab title (the display name), kept for session restore. */
	title?: string;
}

/**
 * VS Code extensions from Open VSX: browse and install them in a panel, use
 * their themes, commands and shortcuts, and run their web versions in a
 * sandboxed extension host. Opt-in: off until turned on in Plugins.
 */
export const vscodeParts: ModuleParts = {
	register({ app, subscriptions: subs, id }) {
		const category = 'VS Code Extensions';
		subs.add(
			app.settings.register([
				{ key: 'vscode.settings', title: 'Extension Settings', description: 'Values for the settings VS Code extensions declare, by their full key, as in VS Code\'s settings.json.', category, type: 'json', default: {} },
				{ key: 'vscode.disabledExtensions', title: 'Turned Off Extensions', description: 'Installed extensions that are off, by id.', category, type: 'json', default: [] },
				{ key: 'vscode.nodePath', title: 'Node.js for Extensions', description: 'The node executable that runs extensions which need Node.js (most language extensions). Empty: the newest Node.js found on this computer. Such extensions get full access to your files.', category, type: 'string', default: '' },
				{ key: 'vscode.askTrust', title: 'Ask Before Extensions Use a Folder', description: 'Extensions with Node.js can run programs and settings that a folder brings along. With this on, they start in a folder only after you said that you trust it.', category, type: 'boolean', default: true },
				{ key: 'vscode.trustedFolders', title: 'Trusted Folders', description: 'Folders that extensions with Node.js may work with, everything in them included.', category, type: 'json', default: [] },
				{
					key: 'vscode.grammars',
					title: 'Highlighting From Extensions',
					description: 'Where the highlighting that extensions bring is used. CreaCore reads some languages fully itself, which also helps folding and going to symbols.',
					category,
					type: 'enum',
					default: 'better',
					options: [
						{ value: 'better', label: 'Where CreaCore has none, or only a rough one' },
						{ value: 'always', label: 'Always' },
						{ value: 'off', label: 'Never' }
					]
				},
				{
					key: 'vscode.customEditors',
					title: 'Editors From Extensions',
					description: 'When a file opens in an editor that an extension brings. "Open With…" always lists them, and can make one the default for a kind of file.',
					category,
					type: 'enum',
					default: 'missing',
					options: [
						{ value: 'missing', label: 'Where CreaCore only has the code editor' },
						{ value: 'always', label: 'Always' },
						{ value: 'manual', label: 'Only when I choose it' }
					]
				}
			])
		);
		subs.add(
			app.panels.register({
				id: EXTENSIONS_PANEL,
				title: 'Extensions',
				icon: Blocks,
				defaultLocation: 'left',
				owner: id,
				component: () => import('./ExtensionsPanel.svelte')
			})
		);
		subs.add(
			app.editors.register({
				typeId: EXTENSION_DETAILS,
				label: 'Extension',
				icon: Blocks,
				owner: id,
				component: () => import('./ExtensionDetails.svelte'),
				session: {
					save: (document) => ({ ...(document.model as ExtensionDetailsModel) }),
					restore: (state) => {
						const model = state as ExtensionDetailsModel;
						return { typeId: EXTENSION_DETAILS, title: model.title ?? model.name, singletonKey: `${EXTENSION_DETAILS}:${model.namespace}.${model.name}`, model };
					}
				}
			})
		);
		// Pages of extensions are not reopened after a restart: only the extension can make them.
		subs.add(app.editors.register({ typeId: WEBVIEW_EDITOR, label: 'Extension Page', icon: Blocks, owner: id, component: () => import('./WebviewEditor.svelte') }));
		subs.add(app.editors.register({ typeId: CUSTOM_EDITOR, label: 'Extension Editor', icon: Blocks, owner: id, component: () => import('./CustomEditor.svelte'), session: customSession(app) }));
		subs.add(app.editors.register({ typeId: DIFF_EDITOR, label: 'Comparison', icon: GitCompare, owner: id, component: () => import('./CompareTexts.svelte') }));
		subs.add(
			app.toolbar.register({
				id: 'vscode.extensions.toggle',
				label: 'Extensions',
				zone: ToolbarZones.start,
				order: 40,
				icon: Blocks,
				command: `workbench.panel.${EXTENSIONS_PANEL}.toggle`,
				toggled: `panelShown.${EXTENSIONS_PANEL}`,
				owner: id
			})
		);
		const commands = [
			{ id: 'vscode.showExtensions', title: 'Show Extensions', handler: () => app.workbench.showPanel(EXTENSIONS_PANEL) },
			{
				id: 'vscode.installFromVsix',
				title: 'Install Extension From VSIX…',
				handler: async () => {
					const { pickOpenPath } = await import('#lib/app/native.ts');
					const path = await pickOpenPath({ title: 'Install Extension From VSIX', filters: [{ name: 'VS Code extension', extensions: ['vsix'] }] });
					if (!path || !extensionHost.current) return;
					const installed = await extensionHost.current.installFile(path);
					app.notifications.success(`Installed ${installed.manifest.displayName ?? installed.manifest.name}`);
				}
			},
			{ id: 'vscode.restartExtensionHost', title: 'Reload Extensions', handler: () => extensionHost.current?.restart() },
			{ id: 'vscode.runTask', title: 'Run Task…', when: 'isTauri', handler: (name?: unknown) => extensionHost.current?.runTask(typeof name === 'string' ? name : undefined) },
			{ id: 'vscode.chooseNode', title: 'Choose Node.js…', handler: () => extensionHost.current?.chooseNode() }
		];
		const step = (back: boolean) => () => {
			const document = app.editorArea.activeDocument;
			if (document?.typeId === CUSTOM_EDITOR && (document.model as CustomEditorModel).page) return extensionHost.current?.stepCustom(document, back);
		};
		const when = `activeEditorType == '${CUSTOM_EDITOR}'`;
		subs.add(app.commands.register({ id: 'vscode.customEditor.undo', title: 'Undo in Extension Editor', category: 'Extensions', keybinding: 'Mod+Z', when, owner: id, handler: step(true) }));
		subs.add(app.commands.register({ id: 'vscode.customEditor.redo', title: 'Redo in Extension Editor', category: 'Extensions', keybinding: ['Mod+Shift+Z', 'Mod+Y'], when, owner: id, handler: step(false) }));
		for (const command of commands) subs.add(app.commands.register({ ...command, category: 'Extensions', owner: id }));
	},
	async activate({ app, subscriptions }) {
		const { ExtensionService } = await import('./host/service.svelte');
		const service = new ExtensionService(app);
		extensionHost.current = service;
		subscriptions.add(
			toDisposable(() => {
				service.dispose();
				if (extensionHost.current === service) extensionHost.current = undefined;
			})
		);
		await service.start();
	}
};

/** Opens the details of an Open VSX extension in an editor tab. */
export function openExtensionDetails(app: import('#lib/app/application.svelte.ts').Application, namespace: string, name: string, title?: string): void {
	app.editorArea.open({ typeId: EXTENSION_DETAILS, title: title ?? name, singletonKey: `${EXTENSION_DETAILS}:${namespace}.${name}`, model: { namespace, name, title: title ?? name } satisfies ExtensionDetailsModel });
}

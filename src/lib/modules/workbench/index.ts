import { t } from '#lib/i18n/index.ts';
import FileText from '@lucide/svelte/icons/file-text';
import Keyboard from '@lucide/svelte/icons/keyboard';
import Shapes from '@lucide/svelte/icons/shapes';
import Settings from '@lucide/svelte/icons/settings';
import Puzzle from '@lucide/svelte/icons/puzzle';
import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
import ChevronUp from '@lucide/svelte/icons/chevron-up';
import LayoutGrid from '@lucide/svelte/icons/layout-grid';
import type { ModuleContext, ModuleDefinition } from '#lib/app/module.ts';
import { ContextKeys } from '#lib/core/context/context-key-service.ts';
import { isMobile } from '#lib/core/platform/platform.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { setCustomTitleBar, setNativeTheme, setWindowTitle } from '#lib/app/native.ts';
import { workbenchCommands, panelToggleCommand, workspaceSwitchCommand } from './commands';
import { WorkbenchMenus, workbenchMenuDefinitions, workbenchMenuItems, workbenchToolbarItems } from './menus';
import { drawnIcons } from '#lib/core/icons/drawn.svelte.ts';
import { materialIcons } from '#lib/core/icons/material.svelte.ts';
import { followLanguage } from './language';
import { followDeveloperMode } from './developer';
import { workbenchSettings } from './settings';
import { EditorTypes, PanelIds } from './ids';
import { createSingletonModel } from './editors/open.svelte';
import { registerProjectCommands } from './project-commands';
import { DEFAULT_SEARCH_EXCLUDE, ProjectFileIndex } from './project-files.svelte';
import { setFileIndex } from './palette';
import { suggestPlugins } from './suggest-plugins';
import { followEditorLayout } from './layout-follower';

/**
 * The workbench module contributes the application's own UI: preference
 * editors, core panels, the General workspace, menus and commands. It uses
 * exactly the same contribution APIs as feature modules.
 */
export const workbenchModule: ModuleDefinition = {
	id: 'workbench',
	name: 'Workbench',
	description: 'Core user interface: commands, menus, settings, keyboard shortcuts and plugins.',
	category: 'Core',
	required: true,
	activation: 'startup',

	register(ctx: ModuleContext) {
		const { app, subscriptions: subs } = ctx;
		subs.add(app.settings.register(workbenchSettings(app)));
		subs.add(followLanguage(app));
		// Asked for early, so that they are there with the first files.
		const icons = app.settings.get('workbench.iconTheme');
		if (icons === 'material' || icons === 'material-gray') materialIcons();
		else if (icons !== 'none' && icons !== 'minimal') drawnIcons();
		for (const command of workbenchCommands(app)) subs.add(app.commands.register({ ...command, owner: ctx.id }));
		for (const menu of workbenchMenuDefinitions) subs.add(app.menus.registerMenu(menu));
		subs.add(app.menus.registerItems(workbenchMenuItems));
		for (const item of workbenchToolbarItems) subs.add(app.toolbar.register({ ...item, owner: ctx.id }));
		subs.add(registerProjectCommands(ctx));
		subs.add(
			app.settings.register([
				{
					key: 'search.exclude',
					title: 'Search Exclude',
					description: 'Folders and files left out of Go to File (Ctrl+P) and Find in Files, on top of Explorer: Exclude. Glob patterns.',
					category: 'Search',
					type: 'json',
					default: DEFAULT_SEARCH_EXCLUDE
				}
			])
		);
		const fileIndex = new ProjectFileIndex(app);
		setFileIndex(fileIndex);
		subs.add({
			dispose: () => {
				setFileIndex(undefined);
				fileIndex.dispose();
			}
		});

		const singletonSession = (typeId: string, title: string) => ({
			save: () => ({}),
			restore: () => ({ typeId, title, singletonKey: typeId, model: createSingletonModel() })
		});
		subs.add(
			app.editors.register({
				typeId: EditorTypes.settings,
				label: 'Settings',
				icon: Settings,
				owner: ctx.id,
				component: () => import('./editors/SettingsEditor.svelte'),
				session: singletonSession(EditorTypes.settings, 'Settings')
			})
		);
		subs.add(
			app.editors.register({
				typeId: EditorTypes.newTab,
				label: 'New Tab',
				icon: LayoutGrid,
				owner: ctx.id,
				replaceable: true,
				component: () => import('./editors/NewTabEditor.svelte'),
				session: { save: () => ({}), restore: () => ({ typeId: EditorTypes.newTab, title: 'New Tab' }) }
			})
		);
		subs.add(
			app.commands.register({
				id: 'workbench.newTab',
				title: 'New Tab',
				category: 'View',
				owner: ctx.id,
				handler: () => app.editorArea.open({ typeId: EditorTypes.newTab, title: 'New Tab' })
			})
		);
		subs.add(
			app.editors.register({
				typeId: EditorTypes.keybindings,
				label: 'Keyboard Shortcuts',
				icon: Keyboard,
				owner: ctx.id,
				component: () => import('./editors/KeybindingsEditor.svelte'),
				session: singletonSession(EditorTypes.keybindings, 'Keyboard Shortcuts')
			})
		);

		subs.add(
			app.editors.register({
				typeId: EditorTypes.fileIcons,
				label: 'File Icons',
				icon: Shapes,
				owner: ctx.id,
				component: () => import('./editors/FileIconsEditor.svelte'),
				session: singletonSession(EditorTypes.fileIcons, 'File Icons')
			})
		);

		subs.add(
			app.editors.register({
				typeId: EditorTypes.plugins,
				label: 'Plugins',
				icon: Puzzle,
				owner: ctx.id,
				component: () => import('./editors/PluginsEditor.svelte'),
				session: singletonSession(EditorTypes.plugins, 'Plugins')
			})
		);

		subs.add(
			app.workspaces.register({
				id: 'general',
				label: 'General',
				description: 'Documents and tools for everyday work',
				icon: FileText,
				order: 0,
				owner: ctx.id,
				layout: {
					left: { size: 280, groups: [{ panels: ['explorer.panel', 'git.panel', PanelIds.openEditors] }] },
					bottom: { size: 220, collapsed: true, groups: [{ panels: [PanelIds.terminal, PanelIds.output, PanelIds.notifications] }] }
				}
			})
		);
	},

	activate(ctx: ModuleContext) {
		const { app, subscriptions: subs } = ctx;

		// Theme follows the setting; the native title bar follows the theme.
		app.theme.setPreference(app.settings.get('workbench.colorTheme'));
		subs.add(app.settings.watch('workbench.colorTheme', (value) => app.theme.setPreference(value)));
		void setNativeTheme(app.theme.current.kind).catch(() => undefined);
		subs.add(suggestPlugins(app));
		subs.add(app.theme.onDidChange(({ scheme }) => void setNativeTheme(scheme).catch(() => undefined)));

		// User keybindings live in settings.
		app.keybindings.setUserKeybindings(app.settings.get('workbench.keybindings'));
		subs.add(app.settings.watch('workbench.keybindings', (value) => app.keybindings.setUserKeybindings(value)));

		// Title bar style; the window starts undecorated, so this also runs at startup.
		const applyTitleBar = () => void setCustomTitleBar(app.settings.get('window.titleBar') !== 'native').catch(() => undefined);
		applyTitleBar();
		subs.add(app.settings.watch('window.titleBar', applyTitleBar));

		// The layout follows the active editor (images use the Graphics layout).
		subs.add(followEditorLayout(app));

		// Session restore preference.
		app.session.setEnabled(app.settings.get('workbench.restoreEditors'));
		subs.add(app.settings.watch('workbench.restoreEditors', (value) => app.session.setEnabled(value)));

		subs.add(followDeveloperMode(app));

		// Context keys used by menus (toggled state).
		const syncVisibilityKeys = () => {
			app.context.set('statusBarVisible', app.settings.get('workbench.statusBar.visible'));
			app.context.set('toolbarVisible', app.settings.get('workbench.toolbar.visible'));
			const editing = !isMobile || app.settings.get('workbench.phoneEditing');
			app.context.set('phoneEditing', editing);
			app.context.set(ContextKeys.simpleMode, !editing);
		};
		syncVisibilityKeys();
		subs.add(app.settings.onDidChange(syncVisibilityKeys));
		subs.add(
			app.events.on('panel:visibilityChanged', ({ panelId, visible }) => app.context.set(`panelOpen.${panelId}`, visible))
		);

		// Generated contributions: one toggle command per panel, one switch command per workspace.
		subs.add(generatedPanelCommands(ctx));
		subs.add(generatedWorkspaceCommands(ctx));

		// Window title reflects the active document and workspace.
		const updateTitle = () => {
			const document = app.editorArea.activeDocument;
			void setWindowTitle([document?.title, app.project.name, 'CreaCore'].filter(Boolean).join(' - '));
		};
		subs.add(app.events.on('project:changed', updateTitle));
		subs.add(app.files.onDidRename(updateTitle));
		subs.add(app.events.on('editor:activeChanged', updateTitle));
		subs.add(app.events.on('workspace:changed', updateTitle));

		// Diagnostics: application events are written to the Output panel.
		const events = app.logs.scoped('events');
		subs.add(app.events.tap((event, payload) => events.debug(`${String(event)} ${JSON.stringify(payload)}`)));

		registerStatusBarItems(ctx);
	}
};

function generatedPanelCommands(ctx: ModuleContext): Disposable {
	const { app } = ctx;
	const registered = new Map<string, Disposable>();
	const add = (id: string) => {
		const descriptor = app.panels.get(id);
		if (!descriptor || registered.has(id)) return;
		const store: Disposable[] = [];
		store.push(app.commands.register({ ...panelToggleCommand(app, id, descriptor.title, descriptor.toggleKeybinding), owner: ctx.id }));
		store.push(
			app.menus.registerItems([
				{ menu: WorkbenchMenus.viewPanels, command: `workbench.panel.${id}.toggle`, title: descriptor.title, toggled: `panelOpen.${id}` }
			])
		);
		registered.set(id, { dispose: () => store.forEach((d) => d.dispose()) });
	};
	for (const panel of app.panels.all()) add(panel.id);
	const subs = [
		app.panels.onDidRegister((d) => add(d.id)),
		app.panels.onDidUnregister((d) => {
			registered.get(d.id)?.dispose();
			registered.delete(d.id);
		})
	];
	return {
		dispose: () => {
			subs.forEach((s) => s.dispose());
			registered.forEach((d) => d.dispose());
		}
	};
}

function generatedWorkspaceCommands(ctx: ModuleContext): Disposable {
	const { app } = ctx;
	let current: Disposable[] = [];
	const sync = () => {
		current.forEach((d) => d.dispose());
		current = [];
		app.workspaces.all().forEach((w) => {
			current.push(app.commands.register({ ...workspaceSwitchCommand(app, w.id, w.label), owner: ctx.id }));
		});
	};
	sync();
	const sub = app.workspaces.onDidChange(sync);
	return {
		dispose: () => {
			sub.dispose();
			current.forEach((d) => d.dispose());
		}
	};
}

function registerStatusBarItems(ctx: ModuleContext): void {
	const { app, subscriptions: subs } = ctx;
	subs.add(
		app.statusBar.register({
			id: 'workbench.workspace',
			name: 'Layout',
			alignment: 'left',
			priority: 100,
			icon: LayoutDashboard,
			text: () => app.workspaces.get(app.workbench.activeWorkspaceId)?.label ?? '',
			tooltip: () => 'Switch layout',
			command: 'workbench.switchWorkspace'
		})
	);
	subs.add(
		app.statusBar.register({
			id: 'workbench.activeEditor',
			name: 'Active Editor',
			alignment: 'left',
			priority: 50,
			text: () => {
				const document = app.editorArea.activeDocument;
				if (!document) return '';
				const type = app.editors.get(document.typeId)?.label ?? document.typeId;
				return document.dirty ? t(`${type} · unsaved`) : type;
			}
		})
	)	// The collapsed bottom panel lives in the status bar: its name and a chevron that expands it.
	subs.add(
		app.statusBar.register({
			id: 'workbench.bottomPanel',
			name: 'Bottom Panel',
			alignment: 'right',
			priority: -10,
			icon: ChevronUp,
			text: () => app.workbench.mergedBottomPanels[0] ?? '',
			tooltip: () => `Show ${app.workbench.mergedBottomPanels.join(', ')} (${app.keybindings.labelFor('workbench.toggleBottomCollapse') ?? 'Collapse/Expand Bottom Panel'})`,
			command: 'workbench.toggleBottomCollapse',
			when: 'bottomPanelMerged'
		})
	);
}

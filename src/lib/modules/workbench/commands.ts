import Layers from '@lucide/svelte/icons/layers';
import Command from '@lucide/svelte/icons/command';
import Search from '@lucide/svelte/icons/search';
import SunMoon from '@lucide/svelte/icons/sun-moon';
import Shapes from '@lucide/svelte/icons/shapes';
import Settings from '@lucide/svelte/icons/settings';
import Puzzle from '@lucide/svelte/icons/puzzle';
import PanelBottom from '@lucide/svelte/icons/panel-bottom';
import PencilRuler from '@lucide/svelte/icons/pencil-ruler';
import type { CommandDescriptor } from '#lib/core/commands/command-registry.ts';
import { ContextKeys } from '#lib/core/context/context-key-service.ts';
import { SYSTEM_THEME } from '#lib/core/theme/theme-service.ts';
import type { QuickPickItem } from '#lib/core/quickinput/quick-input-service.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import {
	openDevtools,
	toggleFullscreen,
	closeWindow,
	isUpdaterAvailable,
	openFolder
} from '#lib/app/native.ts';
import { updates } from '#lib/app/updates.svelte.ts';
import { showCommandPalette, showQuickOpen } from './palette';
import { EditorTypes } from './ids';
import { openSingletonEditor } from './editors/open.svelte';

/** Resolves the target view of an editor command: explicit argument or the active editor. */
function targetView(app: Application, arg: unknown): string | undefined {
	return typeof arg === 'string' ? arg : app.editorArea.activeViewId;
}

export function workbenchCommands(app: Application): CommandDescriptor[] {
	const ea = app.editorArea;
	return [
		// ---- palette & navigation ----------------------------------------------------
		{
			id: 'workbench.showCommands',
			title: 'Show All Commands',
			category: 'View',
			icon: Command,
			keybinding: ['Mod+Shift+P', 'F1'],
			handler: () => showCommandPalette(app)
		},
		{
			id: 'workbench.quickOpen',
			title: 'Go to File, Editor or Layout…',
			category: 'View',
			icon: Search,
			keybinding: 'Mod+P',
			handler: () => showQuickOpen(app)
		},

		// ---- workspaces --------------------------------------------------------------
		{
			id: 'workbench.switchWorkspace',
			title: 'Switch Layout…',
			category: 'Layout',
			handler: async () => {
				const items: QuickPickItem[] = app.workspaces.all().map((w) => ({
					id: w.id,
					label: w.label,
					description: w.id === app.workbench.activeWorkspaceId ? 'current' : w.custom ? 'custom' : w.description
				}));
				const picked = await app.quickInput.show({ placeholder: 'Select a workspace', items });
				if (picked) app.workbench.switchWorkspace(picked.id);
			}
		},
		{
			id: 'workbench.resetLayout',
			title: 'Reset Layout',
			category: 'Layout',
			handler: () => app.workbench.resetLayout()
		},
		{
			id: 'workbench.saveLayoutAs',
			title: 'Save Current Layout As…',
			category: 'Layout',
			handler: async () => {
				const name = await app.dialogs.prompt({
					title: 'Save Current Layout As',
					message: 'Creates a workspace preset from the current panel arrangement.',
					placeholder: 'Layout name',
					okLabel: 'Save',
					validate: (v) =>
						!v.trim()
							? 'Enter a name'
							: app.workspaces.all().some((w) => w.label.toLowerCase() === v.trim().toLowerCase())
								? 'A workspace with this name already exists'
								: undefined
				});
				if (name) {
					app.workbench.saveLayoutAsWorkspace(name);
					app.notifications.success(`Layout “${name.trim()}” saved`);
				}
			}
		},
		{
			id: 'workbench.deleteWorkspace',
			title: 'Delete Custom Layout…',
			category: 'Layout',
			handler: async () => {
				const custom = app.workspaces.all().filter((w) => w.custom);
				if (!custom.length) {
					app.notifications.info('There are no custom layouts', 'Use “Save Current Layout As…” to create one.');
					return;
				}
				const picked = await app.quickInput.show({
					placeholder: 'Select a workspace to delete',
					items: custom.map((w) => ({ id: w.id, label: w.label }))
				});
				if (picked) await app.workbench.deleteCustomWorkspace(picked.id);
			}
		},

		// ---- appearance ----------------------------------------------------------------
		{
			id: 'preferences.selectTheme',
			title: 'Color Theme…',
			category: 'Preferences',
			handler: async () => {
				const previous = app.settings.get('workbench.colorTheme');
				const items: QuickPickItem[] = [
					{ id: SYSTEM_THEME, label: 'System', description: 'Follow the operating system' },
					...app.theme.themes().map((t) => ({ id: t.id, label: t.label, description: t.kind }))
				];
				const picked = await app.quickInput.show({
					placeholder: `Select a color theme (current: ${previous})`,
					items,
					keepOrder: true
				});
				if (picked) app.settings.set('workbench.colorTheme', picked.id);
			}
		},
		{
			id: 'preferences.toggleTheme',
			title: 'Toggle Light/Dark Theme',
			category: 'Preferences',
			icon: SunMoon,
			handler: () => app.settings.set('workbench.colorTheme', app.theme.opposite)
		},
		{
			id: 'workbench.showEditors',
			title: 'Show Editors',
			category: 'View',
			icon: Layers,
			handler: () => app.workbench.showEditors()
		},
		{
			id: 'workbench.togglePhoneEditing',
			title: 'Toggle Editing Tools',
			category: 'View',
			icon: PencilRuler,
			when: ContextKeys.isMobile,
			handler: () => {
				const on = !app.settings.get('workbench.phoneEditing');
				app.settings.set('workbench.phoneEditing', on);
				app.notifications.info(
					on ? 'Editing tools are on' : 'Editing tools are off',
					on
						? 'Pictures, videos and models open in their editors, and every editing command is back.'
						: 'Pictures and videos open in the viewer. Text, Markdown and HTML can still be edited.'
				);
			}
		},
		{
			id: 'workbench.toggleStatusBar',
			title: 'Toggle Status Bar',
			category: 'View',
			handler: () => app.settings.set('workbench.statusBar.visible', !app.settings.get('workbench.statusBar.visible'))
		},
		{
			id: 'workbench.toggleToolbar',
			title: 'Toggle Toolbar',
			category: 'View',
			handler: () => app.settings.set('workbench.toolbar.visible', !app.settings.get('workbench.toolbar.visible'))
		},
		{
			id: 'workbench.toolbar.moveLeft',
			title: 'Move Toolbar to the Left',
			category: 'View',
			handler: () => app.settings.set('workbench.toolbar.position', 'left')
		},
		{
			id: 'workbench.toolbar.moveRight',
			title: 'Move Toolbar to the Right',
			category: 'View',
			handler: () => app.settings.set('workbench.toolbar.position', 'right')
		},
		{
			id: 'workbench.toolbar.moveTop',
			title: 'Move Toolbar to the Top',
			category: 'View',
			handler: () => app.settings.set('workbench.toolbar.position', 'top')
		},
		{
			id: 'workbench.toggleBottomCollapse',
			title: 'Collapse/Expand Bottom Panel',
			category: 'View',
			icon: PanelBottom,
			keybinding: 'Mod+J',
			handler: () => app.workbench.toggleBottomCollapse('workbench.output')
		},
		{
			id: 'workbench.toggleGroupCollapse',
			title: 'Collapse/Expand Active Panel Group',
			category: 'View',
			handler: (panelId?: unknown) => app.workbench.toggleGroupCollapse(typeof panelId === 'string' ? panelId : undefined)
		},
		{
			id: 'workbench.resetCustomization',
			title: 'Reset Menu Bar, Toolbar and Status Bar Layout',
			category: 'View',
			description: 'Shows hidden items again and restores the default order of all shell containers.',
			handler: () => {
				for (const group of ['menubar', 'toolbar', 'statusbar']) app.customization.reset(group);
			}
		},
		{
			id: 'workbench.toggleFullscreen',
			title: 'Toggle Full Screen',
			category: 'View',
			keybinding: 'F11',
			handler: () => toggleFullscreen()
		},

		// ---- preferences editors --------------------------------------------------------
		{
			id: 'preferences.openSettings',
			title: 'Open Settings',
			category: 'Preferences',
			icon: Settings,
			keybinding: 'Mod+,',
			handler: (query?: unknown) =>
				openSingletonEditor(app, EditorTypes.settings, 'Settings', typeof query === 'string' ? { query } : undefined)
		},
		{
			id: 'preferences.openKeybindings',
			title: 'Open Keyboard Shortcuts',
			category: 'Preferences',
			handler: () => openSingletonEditor(app, EditorTypes.keybindings, 'Keyboard Shortcuts')
		},
		{
			id: 'preferences.openFileIcons',
			title: 'Choose File Icons',
			category: 'Preferences',
			icon: Shapes,
			handler: (query?: unknown) =>
				openSingletonEditor(app, EditorTypes.fileIcons, 'File Icons', typeof query === 'string' ? { query } : undefined)
		},

		// ---- panels --------------------------------------------------------------------

		// ---- editors -------------------------------------------------------------------
		{
			id: 'editor.save',
			title: 'Save',
			category: 'File',
			keybinding: 'Mod+S',
			when: ContextKeys.activeEditor,
			handler: async (arg?: unknown) => {
				const document = ea.documentOfView(targetView(app, arg) ?? '');
				if (!document) return;
				if (!document.canSave) {
					app.notifications.info(`“${document.title}” cannot be saved yet`, 'Saving to files arrives with the project system.');
					return;
				}
				await app.documents.save(document.id);
			}
		},
		{
			id: 'editor.close',
			title: 'Close Editor',
			category: 'View',
			keybinding: 'Mod+W',
			when: ContextKeys.activeEditor,
			handler: (arg?: unknown) => {
				const id = targetView(app, arg);
				return id ? ea.closeView(id) : undefined;
			}
		},
		{
			id: 'editor.closeOthers',
			title: 'Close Others',
			category: 'View',
			when: ContextKeys.activeEditor,
			handler: (arg?: unknown) => {
				const id = targetView(app, arg);
				return id ? ea.closeOthers(id) : undefined;
			}
		},
		{
			id: 'editor.closeToTheRight',
			title: 'Close to the Right',
			category: 'View',
			when: ContextKeys.activeEditor,
			hideFromPalette: true,
			handler: (arg?: unknown) => {
				const id = targetView(app, arg);
				return id ? ea.closeToTheRight(id) : undefined;
			}
		},
		{
			id: 'editor.closeAll',
			title: 'Close All Editors',
			category: 'View',
			when: ContextKeys.activeEditor,
			handler: () => ea.closeAll()
		},
		{
			id: 'editor.closeSaved',
			title: 'Close Saved Editors',
			category: 'View',
			when: ContextKeys.activeEditor,
			handler: () => ea.closeSaved()
		},
		{
			id: 'editor.splitRight',
			title: 'Split Editor Right',
			category: 'View',
			keybinding: 'Mod+\\',
			when: ContextKeys.activeEditor,
			handler: (arg?: unknown) => {
				const id = targetView(app, arg);
				if (id) ea.duplicate(id, 'right');
			}
		},
		{
			id: 'editor.splitDown',
			title: 'Split Editor Down',
			category: 'View',
			when: ContextKeys.activeEditor,
			handler: (arg?: unknown) => {
				const id = targetView(app, arg);
				if (id) ea.duplicate(id, 'down');
			}
		},
		{
			id: 'editor.moveToNewGroup',
			title: 'Move Editor into New Group',
			category: 'View',
			when: ContextKeys.activeEditor,
			handler: (arg?: unknown) => {
				const id = targetView(app, arg);
				if (id) ea.moveToNewGroup(id, 'right');
			}
		},
		{
			id: 'editor.moveToNewWindow',
			title: 'Move Editor into New Window',
			category: 'View',
			when: ContextKeys.activeEditor,
			handler: async (arg?: unknown) => {
				const id = targetView(app, arg);
				if (id) await app.moveViewToNewWindow(id);
			}
		},
		{
			id: 'editor.nextTab',
			title: 'Next Editor',
			category: 'View',
			keybinding: 'Ctrl+Tab',
			when: ContextKeys.activeEditor,
			handler: () => ea.cycle(1)
		},
		{
			id: 'editor.previousTab',
			title: 'Previous Editor',
			category: 'View',
			keybinding: 'Ctrl+Shift+Tab',
			when: ContextKeys.activeEditor,
			handler: () => ea.cycle(-1)
		},

		// ---- help & developer ------------------------------------------------------------
		{
			id: 'help.tutorial',
			title: 'Tutorial',
			category: 'Help',
			description: 'The tutorial, documentation and contact pages, over the app; open editors stay as they are.',
			handler: async (topic?: unknown) => (await import('#lib/site/bridge.ts')).openSite(typeof topic === 'string' ? `tutorial#${topic}` : 'tutorial')
		},
		{
			id: 'help.website',
			title: 'Documentation',
			category: 'Help',
			handler: async () => (await import('#lib/site/bridge.ts')).openSite('docs')
		},
		{
			id: 'help.about',
			title: 'About CreaCore',
			category: 'Help',
			handler: async () => {
				const info = app.info;
				await app.dialogs.confirm({
					title: `${info?.name ?? 'CreaCore'} ${info?.version ?? ''}`,
					message: [
						`Platform: ${info?.platform ?? 'unknown'} (${info?.arch ?? '?'})${info?.debug ? ' (debug build)' : ''}`,
						`State directory: ${info?.stateDir ?? 'unknown'}`,
						`Modules: ${app.modules.list().length}, commands: ${app.commands.all().length}`
					].join('\n'),
					buttons: [{ id: 'ok', label: 'OK', kind: 'primary' }],
					cancelId: 'ok'
				});
			}
		},
		{
			id: 'preferences.openPlugins',
			title: 'Open Plugins',
			category: 'Preferences',
			description: 'Turn features on or off without restarting.',
			icon: Puzzle,
			keybinding: 'Mod+Shift+X',
			handler: () => openSingletonEditor(app, EditorTypes.plugins, 'Plugins')
		},
		{
			id: 'developer.showModules',
			title: 'Show Module States',
			category: 'Developer',
			handler: async () => {
				await app.quickInput.show({
					placeholder: 'Registered modules and their lifecycle state',
					items: app.modules.list().map((m) => ({
						id: m.id,
						label: m.name,
						description: m.id,
						hint: m.error ? `failed: ${m.error}` : m.state
					})),
					keepOrder: true
				});
			}
		},
		{
			id: 'help.checkForUpdates',
			title: 'Check for Updates…',
			category: 'Help',
			when: ContextKeys.isTauri,
			handler: () => checkUpdates(app)
		},
		{
			id: 'developer.openStateFolder',
			title: 'Open Application State Folder',
			category: 'Developer',
			when: ContextKeys.isTauri,
			handler: async () => {
				if (app.info?.stateDir) await openFolder(app.info.stateDir);
			}
		},
		{
			id: 'developer.toggleDevtools',
			title: 'Toggle Developer Tools',
			category: 'Developer',
			// Text editors use F12 for Go to Definition, which goes first as it is registered later.
			keybinding: ['F12', 'Mod+Shift+I'],
			when: ContextKeys.developerMode,
			handler: () => openDevtools()
		},
		{
			id: 'developer.runBackgroundTaskDemo',
			title: 'Run Background Task Demo',
			category: 'Developer',
			description: 'Runs a cancellable task with progress to verify the UI stays responsive.',
			handler: async () => {
				try {
					await app.notifications.withProgress(
						{ title: 'Background task demo', cancellable: true, successMessage: 'Background task finished' },
						async (progress, signal) => {
							const steps = 50;
							for (let i = 1; i <= steps; i++) {
								if (signal.aborted) return;
								await new Promise((resolve) => setTimeout(resolve, 80));
								progress.report({ fraction: i / steps, message: `Step ${i} of ${steps}` });
							}
						}
					);
				} catch (error) {
					if ((error as Error).name !== 'OperationCancelledError') throw error;
					app.notifications.info('Background task cancelled');
				}
			}
		},
		{
			id: 'app.quit',
			title: 'Exit',
			category: 'File',
			when: ContextKeys.isTauri,
			handler: () => closeWindow()
		}
	];
}

/** Commands generated for every registered workspace and panel. */
export function workspaceSwitchCommand(app: Application, id: string, label: string): CommandDescriptor {
	return {
		id: `workbench.workspace.${id}`,
		title: `Switch to ${label} Layout`,
		category: 'Layout',
		handler: () => app.workbench.switchWorkspace(id)
	};
}

export function panelToggleCommand(app: Application, id: string, title: string, keybinding?: string): CommandDescriptor {
	return {
		id: `workbench.panel.${id}.toggle`,
		title: `Toggle ${title}`,
		category: 'View',
		keybinding,
		handler: () => app.workbench.togglePanel(id)
	};
}


/** Checks the update endpoint and offers to install and restart. */
async function checkUpdates(app: Application): Promise<void> {
	if (!(await isUpdaterAvailable())) {
		app.notifications.info('Updates are not configured', 'This build has no update endpoint. See docs/decisions/0008-tauri-plugins.md.');
		return;
	}
	const update = await app.notifications.withProgress({ title: 'Checking for updates…' }, () => updates.check());
	if (updates.status === 'error') {
		app.notifications.error('Could not check for updates', updates.error);
		return;
	}
	if (!update) {
		app.notifications.success(`CreaCore ${app.info?.version ?? ''} is up to date`);
		return;
	}
	const choice = await app.dialogs.confirm({
		title: `CreaCore ${update.version} is available`,
		message: [`You have version ${update.currentVersion}.`, update.notes ?? ''].filter(Boolean).join('\n\n'),
		buttons: [
			{ id: 'install', label: 'Install and Restart', kind: 'primary' },
			{ id: 'later', label: 'Later', kind: 'secondary' }
		],
		cancelId: 'later'
	});
	if (choice !== 'install') return;
	await app.notifications.withProgress({ title: `Installing CreaCore ${update.version}` }, () => updates.install(() => app.prepareRestart()));
}

import type { MenuDefinition, MenuEntry } from '#lib/core/menus/menu-registry.ts';
import { MenuIds } from '#lib/core/menus/menu-registry.ts';
import { ToolbarZones, type ToolbarItem } from '#lib/core/toolbar/toolbar-registry.ts';
import ThemeButton from '#lib/shell/ThemeButton.svelte';
import { isMobile } from '#lib/core/platform/platform.ts';

export const WorkbenchMenus = {
	file: 'file',
	edit: 'edit',
	view: 'view',
	viewAppearance: 'view/appearance',
	viewPanels: 'view/panels',
	fileNew: 'file/new',
	fileExtra: 'file/extra',
	preferences: 'file/preferences',
	help: 'help'
} as const;

/** Top-level menus. Menus without visible items are not shown (e.g. Edit until an editor contributes). */
export const workbenchMenuDefinitions: MenuDefinition[] = [
	{ id: WorkbenchMenus.file, title: 'File', order: 10 },
	{ id: WorkbenchMenus.edit, title: 'Edit', order: 20 },
	{ id: WorkbenchMenus.view, title: 'View', order: 30 },
	{ id: WorkbenchMenus.help, title: 'Help', order: 90 },
	{ id: WorkbenchMenus.fileNew, title: 'New', order: 0, parent: WorkbenchMenus.file },
	{ id: WorkbenchMenus.fileExtra, title: 'Extra', order: 0, parent: WorkbenchMenus.file },
	{ id: WorkbenchMenus.preferences, title: 'Preferences', order: 0, parent: WorkbenchMenus.file },
	{ id: WorkbenchMenus.viewAppearance, title: 'Appearance', order: 0, parent: WorkbenchMenus.view },
	{ id: WorkbenchMenus.viewPanels, title: 'Panels', order: 0, parent: WorkbenchMenus.view }
];

const M = WorkbenchMenus;

export const workbenchMenuItems: MenuEntry[] = [
	// File: Open; New and Extra; save; close; Preferences and Exit. Modules
	// put their "new" commands in File > New (group 3_types) and other
	// actions in File > Extra.
	{ menu: M.file, submenu: M.fileNew, title: 'New', group: '2_new', order: 0 },
	{ menu: M.file, submenu: M.fileExtra, title: 'Extra', group: '2_new', order: 1 },
	{ menu: M.file, command: 'editor.save', group: '3_save' },
	{ menu: M.file, command: 'editor.close', group: '4_close' },
	{ menu: M.file, command: 'editor.closeAll', group: '4_close' },
	{ menu: M.file, submenu: M.preferences, title: 'Preferences', group: '9_app', order: 0 },
	{ menu: M.preferences, command: 'preferences.openSettings', title: 'Settings', order: 1 },
	{ menu: M.preferences, command: 'preferences.openKeybindings', title: 'Keyboard Shortcuts', order: 2 },
	{ menu: M.preferences, command: 'preferences.selectTheme', order: 3 },
	{ menu: M.preferences, command: 'preferences.openFileIcons', title: 'File Icons', order: 3.5 },
	{ menu: M.preferences, command: 'preferences.openPlugins', title: 'Plugins', order: 7 },
	{ menu: M.file, command: 'app.quit', group: '9_app', order: 1 },

	// View
	{ menu: M.view, command: 'workbench.showCommands', title: 'Command Palette…', group: '1_palette' },
	{ menu: M.view, command: 'workbench.quickOpen', group: '1_palette' },
	{ menu: M.view, submenu: M.viewAppearance, title: 'Appearance', group: '2_appearance' },
	{ menu: M.viewAppearance, command: 'workbench.toggleToolbar', title: 'Toolbar', toggled: 'toolbarVisible', order: 1 },
	{ menu: M.viewAppearance, command: 'workbench.toggleStatusBar', title: 'Status Bar', toggled: 'statusBarVisible', order: 2 },
	{ menu: M.viewAppearance, command: 'workbench.toggleFullscreen', title: 'Full Screen', order: 3 },
	{ menu: M.viewAppearance, command: 'preferences.toggleTheme', order: 4 },
	{ menu: M.viewAppearance, command: 'workbench.toggleBottomCollapse', order: 5 },
	{ menu: M.viewAppearance, command: 'workbench.resetCustomization', title: 'Reset Bars to Default', order: 6 },
	{ menu: M.viewAppearance, command: 'workbench.resetLayout', order: 7 },
	{ menu: M.view, submenu: M.viewPanels, title: 'Panels', group: '2_appearance' },
	{ menu: M.view, command: 'editor.splitRight', group: '4_editor' },
	{ menu: M.view, command: 'editor.splitDown', group: '4_editor' },

	// Layouts follow the open editor (ADR 0020), so they have no menu of their
	// own; switching, saving and deleting them stay in the command palette and
	// the status bar.

	// Help
	{ menu: M.help, command: 'workbench.showCommands', title: 'Show All Commands', group: '1_start' },
	{ menu: M.help, command: 'preferences.openKeybindings', title: 'Keyboard Shortcuts Reference', group: '1_start' },
	{ menu: M.help, command: 'developer.showModules', group: '2_dev' },
	{ menu: M.help, command: 'developer.runBackgroundTaskDemo', group: '2_dev' },
	{ menu: M.help, command: 'developer.toggleDevtools', group: '2_dev' },
	{ menu: M.help, command: 'developer.openStateFolder', group: '2_dev' },
	{ menu: M.help, command: 'help.checkForUpdates', group: '9_about' },
	{ menu: M.help, command: 'help.about', group: '9_about' },
	{ menu: M.help, command: 'help.website', group: 'z_website' },
	{ menu: M.help, command: 'help.tutorial', group: 'z_website', order: 99 },

	// Editor tab context menu (commands receive the tab's view id)
	{ menu: MenuIds.editorTabContext, command: 'editor.close', title: 'Close', group: '1_close', order: 1 },
	{ menu: MenuIds.editorTabContext, command: 'editor.closeOthers', group: '1_close', order: 2 },
	{ menu: MenuIds.editorTabContext, command: 'editor.closeToTheRight', group: '1_close', order: 3 },
	{ menu: MenuIds.editorTabContext, command: 'editor.closeAll', title: 'Close All', group: '1_close', order: 4 },
	{ menu: MenuIds.editorTabContext, command: 'editor.splitRight', group: '2_split', order: 1 },
	{ menu: MenuIds.editorTabContext, command: 'editor.splitDown', group: '2_split', order: 2 },
	{ menu: MenuIds.editorTabContext, command: 'editor.moveToNewGroup', group: '2_split', order: 3 },
	{ menu: MenuIds.editorTabContext, command: 'editor.moveToNewWindow', group: '2_split', order: 4 },
	{ menu: MenuIds.editorTabContext, command: 'editor.save', group: '3_save' }
];

/** Default toolbar. Users can reorder, move, hide and show every item; the default keeps only the essentials visible. */
export const workbenchToolbarItems: ToolbarItem[] = [
	// Phone layout: the way back from a full-screen side panel to the open editors.
	{ id: 'workbench.editors', label: 'Editors', zone: ToolbarZones.start, order: 0, command: 'workbench.showEditors', when: 'compactLayout', toggled: 'editorsShown', simple: true },
	{ id: 'workbench.commandPalette', label: 'Command Palette', zone: ToolbarZones.end, order: 10, command: 'workbench.showCommands', hiddenByDefault: true },
	{ id: 'workbench.toggleBottomPanel', label: 'Toggle Bottom Panel', zone: ToolbarZones.end, order: 15, command: 'workbench.toggleBottomCollapse', hiddenByDefault: true },
	// Toggles light and dark; a theme list once custom themes exist.
	{ id: 'workbench.toggleTheme', label: 'Color Theme', zone: ToolbarZones.end, order: 20, component: ThemeButton },
	// Phones: one tap between the simple file explorer and viewer, and every editor.
	{ id: 'workbench.phoneEditing', label: 'Editing Tools', zone: ToolbarZones.end, order: 27, command: 'workbench.togglePhoneEditing', toggled: 'phoneEditing', simple: true },
	// Phones have no other quick way to the plugins (the menus are a sheet).
	{ id: 'workbench.plugins', label: 'Plugins', zone: ToolbarZones.end, order: 28, command: 'preferences.openPlugins', hiddenByDefault: !isMobile, simple: true },
	{ id: 'workbench.settings', label: 'Settings', zone: ToolbarZones.end, order: 30, command: 'preferences.openSettings', simple: true }
];

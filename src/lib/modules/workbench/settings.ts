import type { Application } from '#lib/app/application.svelte.ts';
import type { AnySettingDefinition } from '#lib/core/settings/settings-service.ts';
import { ICON_COLLECTIONS, type ChosenIcons, type IconCollection } from '#lib/core/icons/collections.ts';
import { LANGUAGES, detectLanguage, type LanguageChoice } from '#lib/i18n/index.ts';
import { hasWindows } from '#lib/app/native.ts';
import type { UserKeybinding } from '#lib/core/keybindings/keybinding-service.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'workbench.language': LanguageChoice;
		'workbench.colorTheme': string;
		'workbench.startupWorkspace': string;
		'workbench.restoreEditors': boolean;
		'workbench.statusBar.visible': boolean;
		'workbench.tooltipDelay': number;
		'workbench.sidePanelTabs': boolean;
		'workbench.toolbar.visible': boolean;
		'workbench.toolbar.position': 'left' | 'right' | 'top';
		'workbench.toolbar.hideUnused': boolean;
		'workbench.tutorialInMenus': boolean;
		'workbench.settings.expanded': boolean;
		'window.titleBar': 'custom' | 'native';
		'workbench.iconTheme': IconCollection | 'none';
		'workbench.fileIcons': ChosenIcons;
		'workbench.keybindings': UserKeybinding[];
		'workbench.phoneEditing': boolean;
		'workbench.phoneTabs': 'pages' | 'tabs';
		'developer.mode': boolean;
	}
}

/** Settings of the workbench. Some option lists are dynamic and read from the app. */
export const workbenchSettings = (app: Application): AnySettingDefinition[] => [
	{
		key: 'workbench.language',
		title: 'Language',
		description: 'The language of CreaCore. Automatic takes the language of your device. A change shows after a restart.',
		keywords: 'language taal langue sprache idioma nederlands français deutsch español english',
		category: 'General',
		type: 'enum',
		default: 'auto',
		options: () => [
			{ value: 'auto', label: `Automatic (${LANGUAGES[detectLanguage()]})` },
			...Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))
		]
	},
	{
		key: 'workbench.phoneEditing',
		title: 'Editing Tools on This Phone',
		description:
			'Phones start as a file explorer and viewer: pictures and videos open in a viewer, and the image, video and model editors are hidden. Text, Markdown and HTML can still be edited. Turn this on to use every editor here. Has no effect on computers.',
		category: 'Appearance',
		type: 'boolean',
		default: false
	},
	{
		key: 'workbench.phoneTabs',
		title: 'Open Files on Phones',
		description:
			'Pages (default): like a phone browser. The title bar shows the open file and how many are open (tap the number to see them all), and back closes the file and returns to the one before it. Tabs: the tab bar, as on computers. Has no effect on computers.',
		category: 'Appearance',
		type: 'enum',
		default: 'pages',
		options: [
			{ value: 'pages', label: 'Pages' },
			{ value: 'tabs', label: 'Tabs' }
		]
	},
	{
		key: 'workbench.colorTheme',
		title: 'Color Theme',
		description: 'The color theme of the application. "System" follows the operating-system preference.',
		keywords: 'dark mode light mode night colours',
		category: 'Appearance',
		type: 'enum',
		default: 'system',
		options: () => [
			{ value: 'system', label: 'System' },
			...app.theme.themes().map((t) => ({ value: t.id, label: t.label }))
		]
	},
	{
		key: 'workbench.tooltipDelay',
		title: 'Tooltip Delay',
		description: 'Milliseconds before the tooltip of an icon button shows. Things that already show text take a little longer.',
		category: 'Appearance',
		type: 'number',
		default: 60
	},
	{
		key: 'workbench.sidePanelTabs',
		title: 'Show Tabs Above Side Panels',
		description: 'Show the row of panel tabs (Explorer, Source Control, ...) above the side bars. Off: switch panels with the toolbar; a collapsed side bar hides completely.',
		category: 'Appearance',
		type: 'boolean',
		default: false
	},
	{
		key: 'workbench.statusBar.visible',
		title: 'Show Status Bar',
		category: 'Appearance',
		type: 'boolean',
		default: true,
		scope: 'workspace'
	},
	{
		key: 'workbench.toolbar.visible',
		title: 'Show Toolbar',
		category: 'Appearance',
		type: 'boolean',
		default: true,
		scope: 'workspace'
	},
	{
		key: 'workbench.toolbar.position',
		title: 'Toolbar Position',
		description: 'Where the toolbar sits: a vertical bar on the left or right side, or a horizontal bar at the top.',
		category: 'Appearance',
		type: 'enum',
		default: 'left',
		options: [
			{ value: 'left', label: 'Left' },
			{ value: 'right', label: 'Right' },
			{ value: 'top', label: 'Top' }
		]
	},
	{
		key: 'workbench.toolbar.hideUnused',
		title: 'Leave Out Toolbar Buttons Without Use',
		description: 'For example no Media Library button in a folder without pictures, videos or sounds. Right-click the toolbar to always show one of them.',
		category: 'Appearance',
		type: 'boolean',
		default: true
	},
	{
		key: 'workbench.tutorialInMenus',
		title: 'Show in Tutorial',
		description: 'Offers the matching part of the tutorial when you right-click a button.',
		category: 'Appearance',
		type: 'boolean',
		default: true
	},
	{
		key: 'workbench.iconTheme',
		title: 'Icon Collection',
		description: 'Icons for files and folders in the explorer, tabs and lists.',
		category: 'File Icons',
		type: 'enum',
		default: 'material',
		options: [...ICON_COLLECTIONS.map(({ value, label, description }) => ({ value, label: `${label} (${description[0]!.toLowerCase()}${description.slice(1)})` })), { value: 'none', label: 'None' }]
	},
	{
		key: 'workbench.fileIcons',
		title: 'Icons per File Type',
		description: 'Another icon for the file types you choose, from any collection or a picture of your own.',
		category: 'File Icons',
		type: 'json',
		default: {},
		edit: { label: 'Choose Icons…', command: 'preferences.openFileIcons' }
	},
	{
		key: 'workbench.settings.expanded',
		title: 'Show Settings of All Categories',
		description: 'Open this page with every category unfolded. A search always shows what it finds.',
		category: 'Appearance',
		type: 'boolean',
		default: false
	},
	{
		key: 'workbench.editorAssociations',
		title: 'Editor Associations',
		description: 'Which editor opens which files, as glob pattern to editor type, such as {"*.svg": "text.file"}. "Open With…" can set these for you.',
		category: 'Editors',
		type: 'json',
		default: {}
	},
	{
		key: 'window.titleBar',
		title: 'Title Bar',
		description: 'Custom merges the menu bar into the window title bar. Native uses the operating system frame with the menu bar below it.',
		category: 'Window',
		type: 'enum',
		default: 'custom',
		options: [
			{ value: 'custom', label: 'Custom (menu bar in title bar)' },
			{ value: 'native', label: 'Native' }
		]
	},
	{
		key: 'workbench.layoutFollowsEditor',
		title: 'Layout Follows the Active Editor',
		description: 'Switch to the layout made for the active editor (such as Graphics for images), and back to your layout for other files.',
		category: 'Layout',
		type: 'boolean',
		default: true
	},
	{
		key: 'workbench.startupWorkspace',
		title: 'Startup Layout',
		description: 'Layout shown when the application starts. "last" restores the layout that was active when it closed.',
		category: 'Layout',
		type: 'string',
		default: 'last',
		placeholder: 'last'
	},
	{
		key: 'workbench.restoreEditors',
		title: 'Restore Open Editors',
		description: 'Reopen editors from the previous session, including unsaved changes of documents that support it.',
		category: 'Workspace',
		type: 'boolean',
		default: true
	},
	{
		key: 'workbench.keybindings',
		title: 'Keyboard Shortcuts',
		description: 'User keyboard shortcuts. Edit them in the Keyboard Shortcuts editor.',
		category: 'Keyboard',
		type: 'json',
		default: [],
		hidden: true
	},
	{
		key: 'developer.mode',
		title: 'CreaCore Developer Mode',
		description:
			'For people who make plugins: F12 opens the developer tools of the window, to inspect and debug what CreaCore shows. In text editors F12 stays Go to Definition; Toggle Developer Tools in the Help menu works everywhere. Never paste code there that you do not understand: it can do everything CreaCore can.',
		keywords: 'f12 devtools inspect console debug inspector',
		category: 'Developer',
		type: 'boolean',
		default: false,
		// A browser has its own, and phones have none.
		hidden: !hasWindows()
	}
];

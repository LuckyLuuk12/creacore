import Palette from '@lucide/svelte/icons/palette';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { openSingletonEditor, type SingletonEditorModel } from '#lib/modules/workbench/editors/open.svelte.ts';

const THEME_EDITOR = 'workbench.themeEditor';

/** Live editor for design tokens, plus theme import/export as YAML. */
export const themeEditorModule: ModuleDefinition = {
	id: 'theme-editor',
	name: 'Theme Editor',
	description: 'Edit every color, font and size of the interface live, and import or export themes as YAML.',
	category: 'Appearance',
	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.editors.register({
				typeId: THEME_EDITOR,
				label: 'Theme Editor',
				icon: Palette,
				owner: id,
				component: () => import('./ThemeEditor.svelte'),
				session: {
					save: () => ({}),
					restore: () => ({ typeId: THEME_EDITOR, title: 'Theme Editor', singletonKey: THEME_EDITOR, model: { query: '' } satisfies SingletonEditorModel })
				}
			})
		);
		const commands = [
			{
				id: 'preferences.openThemeEditor',
				title: 'Open Theme Editor',
				category: 'Preferences',
				icon: Palette,
				handler: () => openSingletonEditor(app, THEME_EDITOR, 'Theme Editor')
			},
			{
				id: 'preferences.importTheme',
				title: 'Import Theme…',
				category: 'Preferences',
				handler: async () => {
					const { importThemeFromFile } = await import('./theme-files');
					await importThemeFromFile(app);
				}
			},
			{
				id: 'preferences.exportTheme',
				title: 'Export Current Theme…',
				category: 'Preferences',
				handler: async () => {
					const { exportThemeToFile } = await import('./theme-files');
					await exportThemeToFile(app, app.theme.current);
				}
			}
		];
		for (const command of commands) subs.add(app.commands.register({ ...command, owner: id }));
		subs.add(
			app.menus.registerItems([
				{ menu: 'file/preferences', command: 'preferences.openThemeEditor', title: 'Theme Editor', order: 4 },
				{ menu: 'file/preferences', command: 'preferences.importTheme', order: 5 },
				{ menu: 'file/preferences', command: 'preferences.exportTheme', order: 6 }
			])
		);
		subs.add(
			app.toolbar.register({ id: 'workbench.themeEditor', label: 'Theme Editor', zone: ToolbarZones.end, order: 25, command: 'preferences.openThemeEditor', owner: id })
		);
	}
};

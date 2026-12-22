import AppWindow from '@lucide/svelte/icons/app-window';
import Type from '@lucide/svelte/icons/type';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { pickOpenPath } from '#lib/app/native.ts';
import { basename, extname } from '#lib/core/paths/paths.ts';

export const ICON_EDITOR = 'icons.make';
export const FONT_VIEWER = 'fonts.viewer';
const PICTURES = ['png', 'svg', 'webp', 'jpg', 'jpeg'];

/** Icon files for apps and websites from one picture, and looking at fonts. */
export const iconsFontsModule: ModuleDefinition = {
	id: 'icons-fonts',
	name: 'Icons and Fonts',
	category: 'Graphics',
	description: 'Make the icons for Windows, websites, Android and macOS from one picture, and view and compare fonts.',
	enabledByDefault: false,
	suggestFor: { files: ['ttf', 'otf', 'woff', 'woff2'] },

	register({ app, subscriptions: subs, id }) {
		const icon = (path: string) => ({ typeId: ICON_EDITOR, title: `Icons: ${basename(path)}`, singletonKey: `${ICON_EDITOR}:${path}`, model: { path } });
		const font = (path: string) => ({ typeId: FONT_VIEWER, title: basename(path), resource: path });
		subs.add(
			app.editors.register({
				typeId: ICON_EDITOR,
				label: 'Icon Set',
				icon: AppWindow,
				owner: id,
				component: () => import('./IconEditor.svelte'),
				session: {
					save: (d) => d.model,
					restore: (state) => {
						const path = (state as { path?: unknown })?.path;
						return typeof path === 'string' ? icon(path) : undefined;
					}
				}
			})
		);
		subs.add(
			app.editors.register({
				typeId: FONT_VIEWER,
				label: 'Font Viewer',
				icon: Type,
				owner: id,
				component: () => import('./FontViewer.svelte'),
				files: { extensions: ['ttf', 'otf', 'woff', 'woff2'], priority: 'default', simpleMode: 'viewer', open: async (path) => font(path) },
				session: {
					save: (d) => ({ path: d.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown })?.path;
						return typeof path === 'string' ? font(path) : undefined;
					}
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'icons.make',
				title: 'Make Icons from a Picture…',
				category: 'Graphics',
				icon: AppWindow,
				owner: id,
				handler: async (arg?: unknown) => {
					let path = typeof arg === 'string' ? (app.editorArea.documentOfView(arg)?.resource ?? arg) : undefined;
					if (path && !PICTURES.includes(extname(path))) path = undefined;
					path ??= await pickOpenPath({ title: 'Picture for the Icons', filters: [{ name: 'Pictures', extensions: PICTURES }] });
					if (path) app.editorArea.open(icon(path));
				}
			})
		);
		const pictures = (key: string) => PICTURES.map((e) => `${key} == ${e}`);
		subs.add(
			app.menus.registerItems(
				pictures('explorerExt').map((when) => ({ menu: 'explorer/context', command: 'icons.make', title: 'Make Icons…', group: '2_open', order: 9, when: `explorerIsFile && !explorerMulti && ${when}` }))
			)
		);
	}
};

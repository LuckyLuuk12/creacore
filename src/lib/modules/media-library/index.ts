import Images from '@lucide/svelte/icons/images';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { statPath } from '#lib/app/native-project.ts';
import { basename, dirname } from '#lib/core/paths/paths.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { isMobile } from '#lib/core/platform/platform.ts';

export const LIBRARY_EDITOR = 'mediaLibrary';

const libraryDocument = (root: string) => ({ typeId: LIBRARY_EDITOR, title: `Media: ${basename(root) || root}`, singletonKey: `${LIBRARY_EDITOR}:${root}`, model: { root } });

/** The pictures, videos and sounds of a folder as a wall, with ratings, tags and colours. */
export const mediaLibraryModule: ModuleDefinition = {
	id: 'media-library',
	name: 'Media Library',
	category: 'Tools',
	description: 'See all pictures, videos and sounds of a folder at once, rate and tag them, and find them by colour.',
	enabledByDefault: false,
	suggestFor: { folder: (names) => names.filter((n) => /\.(jpe?g|png|webp|gif|heic|avif|mp4|mov|mkv|webm|mp3|wav|flac|m4a)$/.test(n)).length >= 40 },

	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.editors.register({
				typeId: LIBRARY_EDITOR,
				label: 'Media Library',
				icon: Images,
				owner: id,
				component: () => import('./LibraryEditor.svelte'),
				session: {
					save: (d) => d.model,
					restore: (state) => {
						const root = (state as { root?: unknown })?.root;
						return typeof root === 'string' ? libraryDocument(root) : undefined;
					}
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'mediaLibrary.show',
				title: 'Show Media Library',
				category: 'View',
				icon: Images,
				owner: id,
				handler: async (path?: unknown) => {
					const root = typeof path !== 'string' ? app.project.root : (await statPath(path).catch(() => null))?.isDir ? path : dirname(path);
					if (root) app.editorArea.open(libraryDocument(root));
					else app.notifications.info('Open a folder first', 'The media library shows the pictures, videos and sounds of a folder.');
				}
			})
		);
		subs.add(
			app.menus.registerItems([
				{ menu: 'view', command: 'mediaLibrary.show', title: 'Media Library', group: '3_files', order: 2 },
				{ menu: 'explorer/context', command: 'mediaLibrary.show', title: 'Media Library', group: '5_tools', order: 0, when: 'explorerIsFolder && !explorerMulti && !explorerInArchive' }
			])
		);
		subs.add(app.contents.register('media', (path) => /\.(png|jpe?g|gif|webp|avif|bmp|svg|mp4|m4v|webm|mov|mkv|avi|mp3|wav|ogg|opus|flac|m4a|aac)$/.test(path)));
		subs.add(app.toolbar.register({ id: 'mediaLibrary.show', label: 'Media Library', icon: Images, zone: ToolbarZones.start, order: 24, situational: true, hiddenByDefault: isMobile, needs: 'folderHas.media', needsText: 'no pictures, videos or sounds in this folder', command: 'mediaLibrary.show', owner: id }));
	}
};

import Images from '@lucide/svelte/icons/images';
import type { ModuleParts } from '#lib/app/module.ts';
import { statPath } from '#lib/app/native-project.ts';
import { basename, dirname } from '#lib/core/paths/paths.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { isMobile } from '#lib/core/platform/platform.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'mediaLibrary.skipSystem': boolean;
		'mediaLibrary.limit': number;
	}
}

export const LIBRARY_EDITOR = 'mediaLibrary';

const libraryDocument = (root: string) => ({ typeId: LIBRARY_EDITOR, title: `Media: ${basename(root) || root}`, singletonKey: `${LIBRARY_EDITOR}:${root}`, model: { root } });

/** The pictures, videos and sounds of a folder as a wall, with ratings, tags and colours. */
export const mediaLibraryParts: ModuleParts = {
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
		subs.add(
			app.settings.register([
				{ key: 'mediaLibrary.skipSystem', title: 'Skip System Folders', description: 'Leaves out Windows, installed programs and their data when looking through a disk for pictures, videos and sounds.', category: 'Media Library', type: 'boolean', default: true },
				{ key: 'mediaLibrary.limit', title: 'Most Files to Show', description: 'The search stops at this many.', category: 'Media Library', type: 'number', default: 200_000, min: 1000, max: 1_000_000 }
			])
		);
		subs.add(app.contents.register('media', (path) => /\.(png|jpe?g|gif|webp|avif|bmp|svg|mp4|m4v|webm|mov|mkv|avi|mp3|wav|ogg|opus|flac|m4a|aac)$/.test(path)));
		subs.add(app.toolbar.register({ id: 'mediaLibrary.show', label: 'Media Library', icon: Images, zone: ToolbarZones.start, order: 24, situational: true, hiddenByDefault: isMobile, needs: 'folderHas.media', needsText: 'no pictures, videos or sounds in this folder', command: 'mediaLibrary.show', owner: id }));
	}
};

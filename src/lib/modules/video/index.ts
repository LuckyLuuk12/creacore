import AudioLines from '@lucide/svelte/icons/audio-lines';
import CaptionsIcon from '@lucide/svelte/icons/captions';
import Clapperboard from '@lucide/svelte/icons/clapperboard';
import Film from '@lucide/svelte/icons/film';
import FolderOpen from '@lucide/svelte/icons/folder-open';
import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { pickSavePath } from '#lib/app/native.ts';
import { basename, dirname, join, samePath, stem } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { readHead } from '#lib/app/native-project.ts';
import { AUDIO_EXTENSIONS, isTransportStream, PROJECT_EXTENSION, SHARED_VIDEO_EXTENSIONS, STILL_EXTENSIONS, VIDEO_EXTENSIONS } from './timeline';
import { registerAudioSettings } from './audio/views';
import { VideoModel } from './video-model.svelte';

export const VIDEO_EDITOR = 'video.editor';

let untitled = 0;

/**
 * A video edit as an editor document. Opening a media file starts an edit
 * holding it; Save writes a .ccvideo project (asking where the first time),
 * after which the tab is that project.
 */
function videoDocument(app: Application, path: string | undefined, sound = false): DocumentInit {
	const existing = path ? app.documents.all().find((d) => d.typeId === VIDEO_EDITOR && d.resource && samePath(d.resource, path)) : undefined;
	const model = new VideoModel(path, sound);
	if (!path) {
		untitled++;
		model.title = untitled === 1 ? 'Untitled.ccvideo' : `Untitled ${untitled}.ccvideo`;
	}
	model.onChange(() => {
		const document = app.documents.all().find((d) => d.model === model);
		if (document && document.dirty !== model.dirty) {
			document.dirty = model.dirty;
			app.documents.notifyContentChanged(document);
		}
	});
	void model.load(app.settings.get('video.selectOnly'));
	return {
		typeId: VIDEO_EDITOR,
		title: model.title,
		resource: path,
		singletonKey: existing?.singletonKey ?? (path ? `video:${path}` : undefined),
		model,
		// The media file an edit starts from is never written to.
		checksFile: () => !model.projectPath,
		save: async (document) => {
			let target = model.projectPath;
			if (!target) {
				const from = model.sourcePath;
				const name = `${from ? stem(basename(from)) : stem(model.title)}.${PROJECT_EXTENSION}`;
				target = await pickSavePath({
					title: 'Save Video Edit',
					defaultPath: from ? join(dirname(from), name) : name,
					filters: [{ name: 'CreaCore video edit', extensions: [PROJECT_EXTENSION] }]
				});
				if (!target) throw new Error('Save cancelled');
			}
			await model.save(target);
			document.resource = target;
			document.title = model.title;
			app.documents.notifyContentChanged(document);
			app.project.notifyChanged([dirname(target)]);
		}
	};
}

/**
 * Video module: a timeline editor for cutting, moving, speeding up and
 * mixing video, sound and pictures, with a live preview, exported through
 * FFmpeg (in the browser, WebCodecs). It is also the player for video and audio files.
 */
export const videoModule: ModuleDefinition = {
	id: 'video',
	name: 'Video Editor',
	category: 'Editors',
	description: 'Plays and edits video and audio: cut, trim, move, speed, volume curves, several tracks; shows sound as waves, notes and spectrum and tunes it; exports with FFmpeg (in the browser with WebCodecs).',
	activationEvents: ['onWorkspace:video'],

	register(ctx) {
		const { app, subscriptions: subs } = ctx;
		subs.add(registerAudioSettings(app.settings));
		subs.add(app.settings.register([{ key: 'video.selectOnly', title: 'Select the Only Clip', description: 'Opening a video or sound shows its volume and other settings at once.', category: 'Video Editor', type: 'boolean', default: true }]));
		const component = () => import('./VideoEditor.svelte');
		const session = {
			save: (document: { resource?: string }) => ({ path: document.resource }),
			restore: (state: unknown) => {
				const path = (state as { path?: unknown })?.path;
				return typeof path === 'string' ? videoDocument(app, path) : undefined;
			},
			losesChanges: () => true
		};
		subs.add(
			app.editors.register({
				typeId: VIDEO_EDITOR,
				label: 'Video Editor',
				icon: Film,
				owner: ctx.id,
				component,
				files: {
					extensions: [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, PROJECT_EXTENSION],
					priority: 'default',
					simpleMode: 'advanced',
					open: async (path) => videoDocument(app, path),
					// `.ts` and `.mts` are TypeScript unless the file is a transport stream.
					shared: { extensions: SHARED_VIDEO_EXTENSIONS, matches: async (path) => isTransportStream(await readHead(path, 1024)) }
				},
				session
			})
		);
		// Pictures open in the image editor; "Open With" offers a slideshow edit.
		subs.add(
			app.editors.register({
				typeId: `${VIDEO_EDITOR}.still`,
				label: 'Video Editor',
				icon: Film,
				owner: ctx.id,
				component,
				files: { extensions: STILL_EXTENSIONS, priority: 'option', open: async (path) => ({ ...videoDocument(app, path), typeId: `${VIDEO_EDITOR}.still` }) },
				session
			})
		);
		subs.add(
			app.panels.register({
				id: 'video.media',
				title: 'Media',
				icon: FolderOpen,
				defaultLocation: 'right',
				owner: ctx.id,
				component: () => import('./panels/MediaPanel.svelte')
			})
		);
		subs.add(
			app.panels.register({
				id: 'video.clip',
				title: 'Clip',
				icon: SlidersHorizontal,
				defaultLocation: 'right',
				owner: ctx.id,
				component: () => import('./panels/ClipPanel.svelte')
			})
		);
		subs.add(
			app.panels.register({
				id: 'video.captions',
				title: 'Captions',
				icon: CaptionsIcon,
				defaultLocation: 'right',
				owner: ctx.id,
				component: () => import('./panels/CaptionsPanel.svelte')
			})
		);
		subs.add(
			app.commands.register({
				id: 'video.newEdit',
				title: 'New Video Edit',
				category: 'File',
				when: '!simpleMode',
				icon: Clapperboard,
				owner: ctx.id,
				handler: () => void app.editorArea.open(videoDocument(app, undefined))
			})
		);
		subs.add(
			app.commands.register({
				id: 'video.newSoundEdit',
				title: 'New Sound Edit',
				category: 'File',
				when: '!simpleMode',
				icon: AudioLines,
				owner: ctx.id,
				handler: () => void app.editorArea.open(videoDocument(app, undefined, true))
			})
		);
		subs.add(
			app.commands.register({
				id: 'video.newEditFrom',
				title: 'New Video Edit From Files',
				category: 'Video',
				hideFromPalette: true,
				owner: ctx.id,
				handler: async (paths: unknown, together?: unknown) => {
					if (!Array.isArray(paths) || !paths.length) return;
					const init = videoDocument(app, undefined);
					app.editorArea.open(init);
					await (init.model as VideoModel).addMedia(paths as string[], { time: 0, together: together === true });
				}
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'file/new', command: 'video.newEdit', title: 'Video Edit', group: '3_types', order: 5 }, { menu: 'file/new', command: 'video.newSoundEdit', title: 'Sound Edit', group: '3_types', order: 5.5 }]));
		const active = () => {
			const model = app.editorArea.activeDocument?.model;
			return model instanceof VideoModel ? model : undefined;
		};
		const keys = `(activeEditorType == ${VIDEO_EDITOR} || activeEditorType == ${VIDEO_EDITOR}.still) && !inputFocus`;
		subs.add(
			app.commands.register({
				id: 'video.undo',
				title: 'Undo Video Edit',
				category: 'Video',
				keybinding: 'Mod+Z',
				when: keys,
				owner: ctx.id,
				handler: () => active()?.undo()
			})
		);
		subs.add(
			app.commands.register({
				id: 'video.redo',
				title: 'Redo Video Edit',
				category: 'Video',
				keybinding: ['Mod+Y', 'Mod+Shift+Z'],
				when: keys,
				owner: ctx.id,
				handler: () => active()?.redo()
			})
		);
		subs.add(
			app.workspaces.register({
				id: 'video',
				label: 'Video',
				description: 'Video editing; shown automatically while a video edit is active',
				icon: Film,
				order: 11,
				owner: ctx.id,
				editorTypes: [VIDEO_EDITOR, `${VIDEO_EDITOR}.still`],
				layout: {
					left: { size: 240, groups: [{ panels: ['explorer.panel', 'git.panel', 'workbench.openEditors'] }] },
					right: { size: 280, groups: [{ panels: ['video.media'] }, { panels: ['video.clip', 'video.captions'] }] },
					bottom: { size: 220, collapsed: true, groups: [{ panels: ['terminal.panel', 'workbench.output', 'workbench.notifications'] }] }
				}
			})
		);
	},

	activate(ctx) {
		ctx.log.info('Video module activated');
	}
};

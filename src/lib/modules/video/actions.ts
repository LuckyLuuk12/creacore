import type { Application } from '#lib/app/application.svelte.ts';
import { pickOpenPath, pickSavePath } from '#lib/app/native.ts';
import { deletePaths, nativeErrorMessage } from '#lib/app/native-project.ts';
import { basename, dirname, join, stem } from '#lib/core/paths/paths.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { captionStrip } from './captions';
import { tunedSource } from './audio/sound';
import { exportFormats, exportVideo, makePreviewCopy, soundFormats } from './media';
import { defaultText, drawText, textImage } from './text';
import {
	activeAt,
	addText,
	AUDIO_EXTENSIONS,
	flatten,
	remove,
	setSpeed,
	setVolume,
	split,
	SHARED_VIDEO_EXTENSIONS,
	STILL_EXTENSIONS,
	type Asset,
	unlink,
	VIDEO_EXTENSIONS,
	withLinked
} from './timeline';
import type { VideoModel } from './video-model.svelte';

/** Edits the toolbar, keys and panels share. */

/** Cuts the selected clips at the playhead, or every clip under it when none is selected. */
export function splitAtPlayhead(model: VideoModel): void {
	const ids = model.selection.length ? withLinked(model.project, model.selection) : activeAt(model.project, model.time).map((c) => c.id);
	const result = split(model.project, ids, model.time);
	if (!result.ids.length) return;
	model.apply(result.project, 'Cut at Playhead');
	model.selection = result.ids;
}

export function deleteSelection(model: VideoModel): void {
	if (!model.selection.length) return;
	model.apply(remove(model.project, model.selection), 'Delete Clips');
	model.selection = [];
}

export function unlinkSelection(model: VideoModel): void {
	if (model.selection.length) model.apply(unlink(model.project, model.selection), 'Unlink Picture and Sound');
}

export function speedSelection(model: VideoModel, speed: number): void {
	if (model.selection.length) model.apply(setSpeed(model.project, model.selection, speed), `Speed ${speed}×`);
}

export function volumeSelection(model: VideoModel, volume: number): void {
	if (model.selection.length) model.apply(setVolume(model.project, withLinked(model.project, model.selection), volume), 'Change Volume');
}

/** Adds a text clip at the playhead and selects it. */
export function addTextAtPlayhead(model: VideoModel): void {
	const { project, id } = addText(model.project, model.time, defaultText(model.project.height));
	model.apply(project, 'Add Text');
	model.selection = [id];
	model.playing = false;
}

export function zoomToFit(model: VideoModel): void {
	model.scale = Math.min(800, Math.max(2, (model.viewWidth - 40) / Math.max(model.length, 1)));
}

export function stepFrames(model: VideoModel, frames: number): void {
	model.playing = false;
	const frame = 1 / model.project.fps;
	model.time = Math.max(0, Math.min(model.length, Math.round(model.time / frame + frames) * frame));
}

export const SOUND_FILTERS = [{ name: 'Audio', extensions: AUDIO_EXTENSIONS }];
export const MEDIA_FILTERS = [{ name: 'Video, audio and images', extensions: [...VIDEO_EXTENSIONS, ...SHARED_VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...STILL_EXTENSIONS] }];

/** Picks a file and adds it to the media list (and at the playhead when `place`). */
export async function importMedia(app: Application, model: VideoModel, place: boolean): Promise<void> {
	// A picture or video added to a sound edit makes it a video edit.
	const path = await pickOpenPath({ title: 'Add Media', filters: model.soundOnly ? [...SOUND_FILTERS, ...MEDIA_FILTERS] : MEDIA_FILTERS });
	if (!path) return;
	await model.addMedia([path], place ? { time: model.time } : undefined).catch((error) => app.notifications.error('Could not add the file', error.message));
}

/** Asks where a missing media file is now. */
export async function findMedia(app: Application, model: VideoModel, asset: Asset): Promise<void> {
	const path = await pickOpenPath({ title: `Where is ${asset.name}?`, filters: MEDIA_FILTERS });
	if (!path) return;
	try {
		const count = await model.relink(asset.id, path);
		if (count > 1) app.notifications.success(`Found ${count} files`, 'Files that moved the same way were found too.');
	} catch (error) {
		app.notifications.error('Could not use the file', nativeErrorMessage(error));
	}
}

/** Makes small copies of videos for a smooth preview; the export keeps using the originals. */
export async function makePreviewCopies(app: Application, model: VideoModel, assets: Asset[]): Promise<void> {
	const list = assets.filter((a) => a.kind === 'video' && !model.copies[a.path] && !model.missing.includes(a.id));
	if (!list.length) {
		app.notifications.info('Every video already has a preview copy');
		return;
	}
	try {
		await app.notifications.withProgress({ title: 'Making preview copies', source: 'Video', cancellable: true }, async (progress, signal) => {
			for (const [i, asset] of list.entries()) {
				if (signal.aborted) return;
				progress.report({ fraction: i / list.length, message: asset.name });
				const copy = await makePreviewCopy(asset.path, (p) => progress.report({ fraction: (i + p) / list.length, message: asset.name }), signal);
				model.copies = { ...model.copies, [asset.path]: copy };
			}
		});
	} catch (error) {
		const message = nativeErrorMessage(error);
		if (!/cancel/i.test(message)) app.notifications.error('Could not make a preview copy', message);
	}
}

/** Asks where to write and renders the timeline (FFmpeg on the desktop, WebCodecs in the browser). */
export async function exportEdit(app: Application, model: VideoModel, ext: string): Promise<void> {
	if (model.exporting) return;
	if (!model.project.clips.length) {
		app.notifications.info('Nothing to export', 'Add clips to the timeline first.');
		return;
	}
	const lost = model.project.assets.filter((a) => model.missing.includes(a.id) && model.project.clips.some((c) => c.assetId === a.id));
	if (lost.length) {
		app.notifications.error('Some media files are missing', `Find them in the Media panel first: ${lost.map((a) => a.name).join(', ')}`);
		return;
	}
	const formats = model.soundOnly ? soundFormats() : exportFormats();
	const format = formats.find((f) => f.ext === ext) ?? formats[0]!;
	const from = model.sourcePath ?? model.projectPath;
	const name = `${stem(from ? basename(from) : 'Untitled')}${model.sourcePath && !model.dirty ? '' : ' (edit)'}.${format.ext}`;
	const output = await pickSavePath({
		title: model.soundOnly ? 'Export Sound' : 'Export Video',
		defaultPath: from ? join(dirname(from), name) : name,
		filters: [{ name: format.label, extensions: [format.ext] }]
	});
	if (!output) return;
	model.playing = false;
	const made: string[] = [];
	try {
		// Text is drawn here, as the preview shows it, and handed over as pictures.
		const project = { ...flatten(model.project, (c) => (c.text ? textImage(c.text) : undefined)), captions: captionStrip(model.project, drawText) };
		// Tuned sound is made here too, as it is heard in the editor.
		for (const clip of project.clips) {
			if (!clip.tune) continue;
			clip.source = await tunedSource(clip.source, clip.tune);
			clip.tune = undefined;
			made.push(clip.source);
		}
		const job = await exportVideo(project, output, (progress) => {
			if (model.exporting) model.exporting.progress = progress;
		});
		model.exporting = { progress: 0, cancel: job.cancel, target: basename(output) };
		await job.done;
		app.notifications.success(`Exported ${basename(output)}`, output);
		app.project.notifyChanged([dirname(output)]);
	} catch (error) {
		const message = nativeErrorMessage(error);
		if (message === 'export cancelled') app.notifications.info('Export cancelled');
		else app.notifications.error('Export failed', message);
	} finally {
		model.exporting = undefined;
		if (isTauri()) void deletePaths(made, true).catch(() => {});
		else for (const url of made) URL.revokeObjectURL(url);
	}
}

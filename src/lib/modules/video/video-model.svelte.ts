import { readText, statPath, writeText } from '#lib/app/native-project.ts';
import { basename, dirname, extname } from '#lib/core/paths/paths.ts';
import { previewCopy, probe } from './media';
import { candidates, fromNear, nearTo } from './moved';
import {
	addAsset,
	addTrack,
	emptyProject,
	emptySoundEdit,
	isSoundEdit,
	parseProject,
	placeAsset,
	projectLength,
	PROJECT_EXTENSION,
	setTransform,
	withLinked,
	type Asset,
	type Project
} from './timeline';

export type VideoTool = 'select' | 'cut';

export interface Monitor {
	context: AudioContext;
	left: AnalyserNode;
	right: AnalyserNode;
}

/**
 * One open video edit. Opening a video, audio or image file starts an edit
 * holding just that file, so with no changes the editor is a player; saving
 * an edit writes a project file (.ccvideo) and Export renders a new video.
 * Every change is a new project snapshot, which is what undo walks through.
 */
export class VideoModel {
	/** The project file, once there is one. */
	projectPath = $state<string>();
	/** The media file the edit started from, if any. */
	readonly sourcePath?: string;
	title = $state('');
	project = $state<Project>(emptyProject());
	#history = $state<{ project: Project; label: string }[]>([]);
	#index = $state(0);
	#saved = $state(0);
	loaded = $state(false);
	error = $state<string>();

	selection = $state<string[]>([]);
	time = $state(0);
	playing = $state(false);
	tool = $state<VideoTool>('select');
	snapping = $state(true);
	/** Timeline zoom: pixels per second. */
	scale = $state(60);
	/** Width of the visible timeline, for zooming to fit. */
	viewWidth = $state(800);
	/** The timeline's scroll position and the width of its track names; the sound views line up with them. */
	scrollLeft = $state(0);
	headerWidth = $state(128);
	scrollTo?: (left: number) => void;
	/** What is heard now, for the live view; made when playing first starts. */
	monitor = $state.raw<Monitor>();
	/** A running export: progress from 0 to 1. */
	exporting = $state<{ progress: number; cancel: () => void; target: string }>();
	/** The next click in the preview chooses the colour to make transparent. */
	picking = $state(false);
	/** Ids of media files that are not where they were. */
	missing = $state<string[]>([]);
	/** Small copies the preview plays instead, by the original's path. */
	copies = $state<Record<string, string>>({});
	/** Gives the editor keyboard focus after a click in the timeline. */
	focusTimeline?: () => void;

	#listeners = new Set<() => void>();

	constructor(path: string | undefined, sound = false) {
		if (sound) this.project = emptySoundEdit();
		if (path && extname(path) === PROJECT_EXTENSION) this.projectPath = path;
		else this.sourcePath = path;
		this.title = path ? basename(path) : 'Untitled.ccvideo';
		this.#history = [{ project: this.project, label: 'Open' }];
	}

	get length(): number {
		return projectLength(this.project);
	}

	/** Only sound: the editor shows ways to look at it instead of a picture. */
	get soundOnly(): boolean {
		return isSoundEdit(this.project);
	}

	get dirty(): boolean {
		return this.#index !== this.#saved;
	}

	get canUndo(): boolean {
		return this.#index > 0;
	}

	get canRedo(): boolean {
		return this.#index < this.#history.length - 1;
	}

	get undoLabel(): string | undefined {
		return this.canUndo ? this.#history[this.#index]!.label : undefined;
	}

	get redoLabel(): string | undefined {
		return this.canRedo ? this.#history[this.#index + 1]!.label : undefined;
	}

	onChange(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#changed() {
		for (const listener of this.#listeners) listener();
	}

	async load(selectOnly = true): Promise<void> {
		try {
			if (this.projectPath) {
				this.project = await this.#findMedia(parseProject(await readText(this.projectPath)), dirname(this.projectPath));
			} else if (this.sourcePath) {
				const asset = await probe(this.sourcePath);
				this.project = placeAsset(addAsset(asset.kind === 'audio' ? emptySoundEdit() : emptyProject(), asset), asset.id, 0).project;
			}
			this.#history = [{ project: this.project, label: 'Open' }];
			this.#index = 0;
			this.#saved = 0;
			// With one thing to edit, its settings show at once.
			const { clips } = this.project;
			if (selectOnly && clips.length && withLinked(this.project, [clips[0]!.id]).size === clips.length) this.selection = [clips[0]!.id];
		} catch (error) {
			this.error = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error);
		}
		this.loaded = true;
		for (const asset of this.project.assets) {
			if (asset.kind === 'video') void previewCopy(asset.path).then((copy) => copy && (this.copies = { ...this.copies, [asset.path]: copy }));
		}
	}

	/** Takes files that moved along with the project from their new place, and notes the ones that are gone. */
	async #findMedia(project: Project, folder: string): Promise<Project> {
		const there = (path: string) => statPath(path).then(Boolean, () => false);
		const missing: string[] = [];
		const assets = await Promise.all(
			project.assets.map(async (asset): Promise<Asset> => {
				if (await there(asset.path)) return asset;
				const near = asset.near ? fromNear(folder, asset.near) : undefined;
				if (near && (await there(near))) return { ...asset, path: near };
				missing.push(asset.id);
				return asset;
			})
		);
		this.missing = missing;
		return { ...project, assets };
	}

	/** Uses `path` for a media file; other missing files that moved the same way are found too. Returns how many were. */
	async relink(id: string, path: string): Promise<number> {
		const asset = this.project.assets.find((a) => a.id === id);
		if (!asset) return 0;
		const found = new Map<string, Asset>([[id, await probe(path)]]);
		if (found.get(id)!.kind !== asset.kind) throw new Error(`${basename(path)} is not the same kind of file as ${asset.name}`);
		for (const other of this.project.assets) {
			if (other.id === id || !this.missing.includes(other.id)) continue;
			for (const place of candidates(other.path, { from: asset.path, to: path })) {
				if (basename(place) !== basename(other.path) || !(await statPath(place).catch(() => null))) continue;
				const info = await probe(place).catch(() => undefined);
				if (info?.kind !== other.kind) continue;
				found.set(other.id, info);
				break;
			}
		}
		this.missing = this.missing.filter((m) => !found.has(m));
		this.apply({ ...this.project, assets: this.project.assets.map((a) => (found.has(a.id) ? { ...found.get(a.id)!, id: a.id } : a)) }, 'Find Media');
		return found.size;
	}

	/** Records `next` as one undo step. */
	apply(next: Project, label: string): void {
		if (next === this.project) return;
		this.#history = [...this.#history.slice(0, this.#index + 1), { project: next, label }];
		// Two hundred steps back are plenty and keep memory flat.
		if (this.#history.length > 200) {
			this.#history = this.#history.slice(-200);
			this.#saved -= this.#index + 2 - this.#history.length;
		}
		this.#index = this.#history.length - 1;
		this.project = next;
		this.#prune();
		this.#changed();
	}

	/** Replaces the current step without a new one (while dragging). */
	preview(next: Project): void {
		this.project = next;
	}

	/** Ends a drag that changed the project with `preview`: one undo step, or nothing when it ended where it began. */
	commit(label: string): void {
		const before = this.#history[this.#index]!.project;
		if (JSON.stringify(before) === JSON.stringify(this.project)) {
			this.project = before;
			return;
		}
		const next = this.project;
		this.project = before;
		this.apply(next, label);
	}

	undo(): void {
		if (!this.canUndo) return;
		this.#index--;
		this.project = this.#history[this.#index]!.project;
		this.#prune();
		this.#changed();
	}

	redo(): void {
		if (!this.canRedo) return;
		this.#index++;
		this.project = this.#history[this.#index]!.project;
		this.#prune();
		this.#changed();
	}

	/** Drops selected clips that no longer exist. */
	#prune() {
		const ids = new Set(this.project.clips.map((c) => c.id));
		if (this.selection.some((id) => !ids.has(id))) this.selection = this.selection.filter((id) => ids.has(id));
	}

	/** The project file's text, with media also as seen from `folder`. */
	serialize(folder?: string): string {
		const assets = this.project.assets.map(({ near: _, ...asset }) => {
			const near = folder && nearTo(folder, asset.path);
			return near ? { ...asset, near } : asset;
		});
		return JSON.stringify({ ...this.project, assets }, null, '\t');
	}

	async save(path: string): Promise<void> {
		const step = this.#history[this.#index];
		await writeText(path, this.serialize(dirname(path)));
		this.projectPath = path;
		this.title = basename(path);
		this.#saved = step ? this.#history.indexOf(step) : this.#index;
		this.#changed();
	}

	/**
	 * Adds files to the project's media and, with `at`, to the timeline: one
	 * after another, or `together` with the later ones small in a corner on
	 * tracks above (a screen recording with the camera).
	 */
	async addMedia(paths: string[], at?: { time: number; trackId?: string; together?: boolean }): Promise<string[]> {
		const errors: string[] = [];
		let project = this.project;
		let time = at?.time ?? 0;
		const placed: string[] = [];
		/** Tracks used by files that go on top of each other. */
		const used = { video: 0, audio: 0 };
		for (const path of paths) {
			let asset = project.assets.find((a) => a.path === path);
			if (!asset) {
				try {
					asset = await probe(path);
				} catch (error) {
					errors.push(error instanceof Error ? error.message : String(error));
					continue;
				}
				project = addAsset(project, asset);
			}
			if (at) {
				const kind = asset.kind === 'audio' ? 'audio' : 'video';
				if (at.together && placed.length && project.tracks.filter((t) => t.kind === kind).length <= used[kind]) project = addTrack(project, kind);
				const above = at.together ? project.tracks.filter((t) => t.kind === kind)[used[kind]]?.id : undefined;
				const result = placeAsset(project, asset.id, time, above ?? at.trackId);
				project = result.project;
				if (at.together && placed.length && kind === 'video') project = setTransform(project, result.ids, (t) => ({ ...t, scale: 0.24, x: project.width * 0.36, y: project.height * 0.36 }));
				placed.push(...result.ids);
				used[kind]++;
				if (kind === 'video' && asset.hasAudio) used.audio++;
				// Several files dropped at once go one after another.
				if (!at.together) time = Math.max(time, ...project.clips.filter((c) => result.ids.includes(c.id)).map((c) => c.start + (c.out - c.in) / c.speed));
			}
		}
		this.apply(project, at ? 'Add to Timeline' : 'Import Media');
		if (placed.length) this.selection = placed;
		if (errors.length) throw new Error(errors.join('\n'));
		return placed;
	}
}

import { readText, writeText } from '#lib/app/native-project.ts';
import { basename, extname } from '#lib/core/paths/paths.ts';
import { probe } from './media';
import {
	addAsset,
	emptyProject,
	parseProject,
	placeAsset,
	projectLength,
	PROJECT_EXTENSION,
	type Project
} from './timeline';

export type VideoTool = 'select' | 'cut';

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
	/** A running export: progress from 0 to 1. */
	exporting = $state<{ progress: number; cancel: () => void; target: string }>();
	/** Gives the editor keyboard focus after a click in the timeline. */
	focusTimeline?: () => void;

	#listeners = new Set<() => void>();

	constructor(path: string | undefined) {
		if (path && extname(path) === PROJECT_EXTENSION) this.projectPath = path;
		else this.sourcePath = path;
		this.title = path ? basename(path) : 'Untitled.ccvideo';
		this.#history = [{ project: this.project, label: 'Open' }];
	}

	get length(): number {
		return projectLength(this.project);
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

	async load(): Promise<void> {
		try {
			if (this.projectPath) {
				this.project = parseProject(await readText(this.projectPath));
			} else if (this.sourcePath) {
				const asset = await probe(this.sourcePath);
				this.project = placeAsset(addAsset(emptyProject(), asset), asset.id, 0).project;
			}
			this.#history = [{ project: this.project, label: 'Open' }];
			this.#index = 0;
			this.#saved = 0;
		} catch (error) {
			this.error = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error);
		}
		this.loaded = true;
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

	serialize(): string {
		return JSON.stringify(this.project, null, '\t');
	}

	async save(path: string): Promise<void> {
		await writeText(path, this.serialize());
		this.projectPath = path;
		this.title = basename(path);
		this.#saved = this.#index;
		this.#changed();
	}

	/** Adds files to the project's media and, with `at`, to the timeline. */
	async addMedia(paths: string[], at?: { time: number; trackId?: string }): Promise<string[]> {
		const errors: string[] = [];
		let project = this.project;
		let time = at?.time ?? 0;
		const placed: string[] = [];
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
				const result = placeAsset(project, asset.id, time, at.trackId);
				project = result.project;
				placed.push(...result.ids);
				// Several files dropped at once go one after another.
				time = Math.max(time, ...project.clips.filter((c) => result.ids.includes(c.id)).map((c) => c.start + (c.out - c.in) / c.speed));
			}
		}
		this.apply(project, at ? 'Add to Timeline' : 'Import Media');
		if (placed.length) this.selection = placed;
		if (errors.length) throw new Error(errors.join('\n'));
		return placed;
	}
}

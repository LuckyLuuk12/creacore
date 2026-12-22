import type { Application } from '#lib/app/application.svelte.ts';
import { createPath, listDir, listFiles, nativeErrorMessage, readText, statPath, writeText } from '#lib/app/native-project.ts';
import { thumbnailUrl } from '#lib/app/thumbnails.ts';
import { dirname, isUnder, join, relative } from '#lib/core/paths/paths.ts';
import { MARKS_FILE, mainColors, mediaOf, moveMarks, parseMarks, writeMarks, type Marks, type MediaFile, type Rgb } from './library';

/** The pictures, videos and sounds of one folder, with the user's ratings and tags. */
export class MediaLibrary {
	files = $state.raw<MediaFile[]>([]);
	marks = $state.raw<ReadonlyMap<string, Marks>>(new Map());
	/** Main colours by path; filled when a colour is first asked for. */
	colors = $state.raw<ReadonlyMap<string, readonly Rgb[]>>(new Map());
	coloring = $state<number>();
	loading = $state(true);
	truncated = $state(false);
	error = $state<string>();
	/** The marks file is there but cannot be read: it is never overwritten then. */
	broken = $state<string>();

	#timer: ReturnType<typeof setTimeout> | undefined;
	#writing: Promise<unknown> = Promise.resolve();
	#disposables: { dispose(): void }[];
	#gone = false;

	constructor(
		private readonly app: Application,
		readonly root: string
	) {
		this.#disposables = [
			app.project.onDidChangeFiles((folders) => {
				if (!folders.some((f) => f === root || isUnder(f, root))) return;
				clearTimeout(this.#timer);
				this.#timer = setTimeout(() => void this.scan(), 400);
			}),
			app.files.onDidRename(({ from, to }) => {
				const [a, b] = [this.name(from), this.name(to)];
				if (a && b && [...this.marks.keys()].some((k) => k === a || k.startsWith(`${a}/`))) {
					this.marks = moveMarks(this.marks, a, b);
					void this.#save();
				}
			})
		];
		void this.#open();
	}

	full(file: string): string {
		return join(this.root, file);
	}
	name(path: string): string | undefined {
		return isUnder(path, this.root) ? relative(this.root, path)?.replace(/\\/g, '/') : undefined;
	}

	async #open(): Promise<void> {
		await this.#readMarks();
		await this.scan();
	}

	async #readMarks(): Promise<void> {
		const path = this.full(MARKS_FILE);
		if (!(await statPath(path).catch(() => null))) return;
		try {
			this.marks = parseMarks(await readText(path));
			this.broken = undefined;
		} catch (error) {
			this.broken = nativeErrorMessage(error);
		}
	}

	async scan(): Promise<void> {
		try {
			const { files, truncated } = await listFiles(this.root, { exclude: ['node_modules', ...this.app.settings.get('explorer.exclude')] });
			const media = files.flatMap((f) => mediaOf(f) ?? []);
			// Sizes and dates come from listing the folders that hold media.
			const folders = [...new Set(media.map((f) => dirname(this.full(f.path))))];
			const info = new Map<string, { size: number; modified?: number }>();
			for (let i = 0; i < folders.length; i += 16) {
				const lists = await Promise.all(folders.slice(i, i + 16).map((f) => listDir(f).catch(() => [])));
				for (const entry of lists.flat()) info.set(this.name(entry.path) ?? '', entry);
			}
			if (this.#gone) return;
			this.files = media.map((f) => ({ ...f, size: info.get(f.path)?.size ?? 0, modified: info.get(f.path)?.modified ?? 0 }));
			this.truncated = truncated;
			this.error = undefined;
		} catch (error) {
			this.error = nativeErrorMessage(error);
		}
		this.loading = false;
	}

	mark(paths: Iterable<string>, change: (marks: Marks) => Marks): void {
		if (this.broken) return void this.app.notifications.warn('The marks of this folder cannot be changed', `${MARKS_FILE}: ${this.broken}`);
		const next = new Map(this.marks);
		for (const p of paths) next.set(p, change(next.get(p) ?? { rating: 0, tags: [] }));
		this.marks = next;
		void this.#save();
	}

	#save(): Promise<unknown> {
		if (this.broken) return Promise.resolve();
		const text = writeMarks(this.marks);
		return (this.#writing = this.#writing
			.then(async () => {
				const path = this.full(MARKS_FILE);
				if (!(await statPath(dirname(path)).catch(() => null))) await createPath(dirname(path), true);
				await writeText(path, text);
			})
			.catch((error) => this.app.reportError(error, 'Could not save the ratings and tags')));
	}

	/** Finds the main colours of all pictures that have none yet, from their thumbnails. */
	async findColors(): Promise<void> {
		if (this.coloring !== undefined) return;
		const todo = this.files.filter((f) => f.kind !== 'audio' && !this.colors.has(f.path));
		if (!todo.length) return;
		this.coloring = 0;
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 32;
		const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
		const found = new Map(this.colors);
		for (let i = 0; i < todo.length && !this.#gone; i += 8) {
			await Promise.all(
				todo.slice(i, i + 8).map(async (f) => {
					try {
						const url = await thumbnailUrl(this.full(f.path), f.modified || undefined);
						if (!url) return void found.set(f.path, []);
						const image = new Image();
						image.src = url;
						await image.decode();
						ctx.clearRect(0, 0, 32, 32);
						ctx.drawImage(image, 0, 0, 32, 32);
						found.set(f.path, mainColors(ctx.getImageData(0, 0, 32, 32).data));
					} catch {
						found.set(f.path, []);
					}
				})
			);
			this.colors = new Map(found);
			this.coloring = Math.min(1, (i + 8) / todo.length);
		}
		this.coloring = undefined;
	}

	dispose(): void {
		this.#gone = true;
		clearTimeout(this.#timer);
		for (const d of this.#disposables) d.dispose();
	}
}

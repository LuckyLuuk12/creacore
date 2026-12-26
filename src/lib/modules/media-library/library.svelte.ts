import type { Application } from '#lib/app/application.svelte.ts';
import { createPath, findFiles, listDir, nativeErrorMessage, readText, statPath, writeText } from '#lib/app/native-project.ts';
import { thumbnailUrl } from '#lib/app/thumbnails.ts';
import { dirname, isUnder, join, relative } from '#lib/core/paths/paths.ts';
import { VIEWER_MEDIA } from '#lib/modules/files/media.ts';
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
	/** The user stopped the search before its end. */
	stopped = $state(false);
	/** How far the search is. */
	folders = $state(0);
	found = $state(0);
	error = $state<string>();
	/** The marks file is there but cannot be read: it is never overwritten then. */
	broken = $state<string>();

	#timer: ReturnType<typeof setTimeout> | undefined;
	#writing: Promise<unknown> = Promise.resolve();
	#disposables: { dispose(): void }[];
	#gone = false;
	#search: ReturnType<typeof findFiles> | undefined;
	#changed = new Set<string>();

	constructor(
		private readonly app: Application,
		readonly root: string
	) {
		this.#disposables = [
			app.project.onDidChangeFiles((folders) => {
				const mine = folders.filter((f) => f === root || isUnder(f, root));
				if (!mine.length) return;
				for (const f of mine) this.#changed.add(f);
				clearTimeout(this.#timer);
				this.#timer = setTimeout(() => this.#update(), 400);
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

	#update(): void {
		// Changes during a search wait for its end.
		if (this.#search) return void (this.#timer = setTimeout(() => this.#update(), 1000));
		const folders = [...this.#changed];
		this.#changed.clear();
		void this.#refresh(folders);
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

	/** Looks through the whole folder; files show as they are found. */
	async scan(): Promise<void> {
		this.stop();
		const { settings } = this.app;
		const found: MediaFile[] = [];
		// Files from before stay until the new list is there, so nothing jumps on a second look.
		const again = this.files.length > 0;
		let shown = 0;
		let pause = 250;
		const show = () => {
			const before = performance.now();
			this.files = [...found];
			shown = found.length;
			// The more there is to sort, the less often.
			requestAnimationFrame(() => (pause = Math.max(250, (performance.now() - before) * 8)));
		};
		let last = performance.now();
		this.loading = true;
		this.folders = 0;
		const search = findFiles(this.root, VIEWER_MEDIA, { ...this.#options(), skipSystem: settings.get('mediaLibrary.skipSystem'), limit: settings.get('mediaLibrary.limit') }, (files, folders) => {
			for (const f of files) {
				const media = mediaOf(f.path, f.size, f.modified);
				if (media) found.push(media);
			}
			this.folders = folders;
			this.found = found.length;
			if (again || found.length === shown || (shown && performance.now() - last < pause)) return;
			last = performance.now();
			show();
		});
		this.#search = search;
		try {
			const truncated = await search.done;
			if (this.#search !== search) return;
			this.truncated = truncated;
			this.stopped = false;
			this.error = undefined;
		} catch (error) {
			if (this.#search !== search) return;
			this.error = nativeErrorMessage(error);
		}
		this.#search = undefined;
		if (this.#gone) return;
		if (again || shown !== found.length) show();
		this.loading = false;
	}

	/** Stops looking; what was found stays. */
	stop(): void {
		if (!this.#search) return;
		this.#search.stop();
		this.#search = undefined;
		this.loading = false;
		this.stopped = true;
	}

	#options() {
		return { exclude: ['node_modules', ...this.app.settings.get('explorer.exclude')] };
	}

	/** Looks again only in the folders where something changed: a whole disk takes too long for every change. */
	async #refresh(folders: string[]): Promise<void> {
		if (this.#search || !this.files.length || folders.length > 40) return this.scan();
		let files = this.files;
		for (const folder of folders) {
			const name = this.name(folder) ?? '';
			const prefix = name ? `${name}/` : '';
			const entries = await listDir(folder, this.#options()).catch(() => undefined);
			if (this.#gone) return;
			// A folder that is gone takes its files along.
			const there = new Set(entries?.filter((e) => e.isDir).map((e) => e.name));
			const own: MediaFile[] = [];
			for (const e of entries ?? []) {
				const media = e.isDir ? undefined : mediaOf(prefix + e.name, e.size, e.modified);
				if (media) own.push(media);
			}
			const known = new Set<string>();
			files = files.filter((f) => {
				if (!f.path.startsWith(prefix)) return true;
				const slash = f.path.indexOf('/', prefix.length);
				if (slash < 0) return false;
				const sub = f.path.slice(prefix.length, slash);
				known.add(sub);
				return there.has(sub);
			});
			files.push(...own);
			// Folders that just came, with what is in them.
			const fresh = (entries ?? []).filter((e) => e.isDir && !e.isSymlink && !known.has(e.name) && (e.modified ?? 0) > Date.now() - 60_000);
			for (const e of fresh) {
				await findFiles(e.path, VIEWER_MEDIA, this.#options(), (more) => {
					for (const f of more) {
						const media = mediaOf(`${prefix}${e.name}/${f.path}`, f.size, f.modified);
						if (media) files.push(media);
					}
				}).done.catch(() => false);
			}
		}
		if (this.#gone || this.#search) return;
		// Two changed folders may lie in each other.
		this.files = [...new Map(files.map((f) => [f.path, f])).values()];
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
	async findColors(wanted: () => boolean = () => true): Promise<void> {
		if (this.coloring !== undefined) return;
		const todo = this.files.filter((f) => f.kind !== 'audio' && !this.colors.has(f.path));
		if (!todo.length) return;
		this.coloring = 0;
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 32;
		const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
		const found = new Map(this.colors);
		for (let i = 0; i < todo.length && !this.#gone && wanted(); i += 8) {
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
		this.stop();
		clearTimeout(this.#timer);
		for (const d of this.#disposables) d.dispose();
	}
}

import type { Application } from '#lib/app/application.svelte.ts';
import { listFiles, readText } from '#lib/app/native-project.ts';
import { join } from '#lib/core/paths/paths.ts';
import { LinkResolver, parseNote, type ParsedNote } from './parse';

const isNote = (file: string) => /\.(md|markdown|mdown|mkd)$/i.test(file);

export interface Backlink {
	from: string;
	line: number;
	text: string;
}

/**
 * Links, tags and tasks of all notes in the open folder. Read once someone
 * needs them and kept up to date from the folders the watcher reports.
 * Paths are relative to the folder, with "/".
 */
export class NoteIndex {
	notes = $state.raw<ReadonlyMap<string, ParsedNote>>(new Map());
	busy = $state(false);
	ready = $state(false);

	#app: Application;
	#files: string[] = [];
	#resolver = new LinkResolver([]);
	#stale: Set<string> | 'all' = 'all';
	#working: Promise<void> | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#users = 0;
	#subscriptions: { dispose(): void }[] = [];

	constructor(app: Application) {
		this.#app = app;
	}

	/** Keeps the index current until the result is called. */
	use(): () => void {
		if (this.#users++ === 0) {
			this.#stale = 'all';
			this.#subscriptions = [
				this.#app.project.onDidChangeFiles((folders) => {
					if (this.#stale !== 'all') for (const folder of folders) this.#stale.add(this.#relative(folder));
					this.#later();
				}),
				this.#app.project.onDidChange(() => {
					this.notes = new Map();
					this.ready = false;
					this.#stale = 'all';
					this.#later();
				})
			];
			void this.update();
		}
		return () => {
			if (--this.#users > 0) return;
			clearTimeout(this.#timer);
			this.#subscriptions.forEach((s) => s.dispose());
		};
	}

	#relative(path: string): string {
		// The folder itself comes back unchanged.
		const file = this.#app.project.relative(path);
		return file === path ? '' : file.replace(/\\/g, '/').replace(/^\.$/, '');
	}

	#later(): void {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.update(), 300);
	}

	async update(): Promise<void> {
		while (this.#working) await this.#working;
		this.#working = this.#read().finally(() => (this.#working = undefined));
		return this.#working;
	}

	async #read(): Promise<void> {
		const root = this.#app.project.root;
		const stale = this.#stale;
		this.#stale = new Set();
		if (!root || (stale !== 'all' && !stale.size)) return;
		this.busy = true;
		try {
			const { files } = await listFiles(root, { exclude: ['.git', 'node_modules', '.trash'] });
			const notes = new Map<string, ParsedNote>();
			const changed: string[] = [];
			for (const file of files.filter(isNote)) {
				const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
				const known = stale !== 'all' && !stale.has(folder) ? this.notes.get(file) : undefined;
				if (known) notes.set(file, known);
				else changed.push(file);
			}
			let next = 0;
			await Promise.all(
				Array.from({ length: 12 }, async () => {
					while (next < changed.length) {
						const file = changed[next++]!;
						const text = await readText(join(root, ...file.split('/'))).catch(() => undefined);
						if (text !== undefined) notes.set(file, parseNote(text));
					}
				})
			);
			if (this.#app.project.root !== root) return;
			this.#files = files;
			this.#resolver = new LinkResolver(files);
			this.notes = new Map([...notes].sort(([a], [b]) => a.localeCompare(b)));
			this.ready = true;
		} catch (error) {
			this.#app.log.warn(`Could not read the notes: ${String(error)}`);
		} finally {
			this.busy = false;
		}
	}

	/** Takes over a note's text that is being written, so that nobody waits for the watcher. */
	replace(file: string, text: string): void {
		if (!this.notes.has(file)) return void this.#later();
		this.notes = new Map(this.notes).set(file, parseNote(text));
	}

	path(file: string): string {
		return join(this.#app.project.root ?? '', ...file.split('/'));
	}

	/** The index's name for an open file, if it is a note in the folder. */
	fileOf(path: string | undefined): string | undefined {
		if (!path || !this.#app.project.root) return undefined;
		const file = this.#relative(path);
		return this.notes.has(file) ? file : undefined;
	}

	/** What each note links to: files that exist, and names of notes that do not. */
	readonly links = $derived.by(() => {
		const out = new Map<string, { to: string; exists: boolean; line: number }[]>();
		for (const [file, note] of this.notes)
			out.set(
				file,
				note.links.flatMap((l) => {
					const to = this.#resolver.resolve(file, l.target);
					if (to === file) return [];
					return [{ to: to ?? l.target.split('#')[0]!, exists: !!to, line: l.line }];
				})
			);
		return out;
	});

	readonly backlinks = $derived.by(() => {
		const out = new Map<string, Backlink[]>();
		for (const [from, links] of this.links)
			for (const l of links) {
				if (!l.exists) continue;
				const list = out.get(l.to) ?? [];
				if (!list.some((b) => b.from === from && b.line === l.line)) list.push({ from, line: l.line, text: this.notes.get(from)?.lines[l.line]?.trim() ?? '' });
				out.set(l.to, list);
			}
		return out;
	});

	/** Notes per tag, and per parent of a nested tag. */
	readonly tags = $derived.by(() => {
		const out = new Map<string, Map<string, number>>();
		for (const [file, note] of this.notes)
			for (const { tag, line } of note.tags) {
				const parts = tag.split('/');
				for (let i = 1; i <= parts.length; i++) {
					const name = parts.slice(0, i).join('/');
					if (!out.has(name)) out.set(name, new Map());
					if (!out.get(name)!.has(file)) out.get(name)!.set(file, line);
				}
			}
		return new Map([...out].sort(([a], [b]) => a.localeCompare(b)));
	});

	/** All files of the folder, for links and embeds. */
	get files(): readonly string[] {
		return this.#files;
	}
}

/** Whether the links panel was open when CreaCore started: then nobody asked for it just now. */
export const linksPanel = { restored: false };

let shared: { app: Application; index: NoteIndex } | undefined;
/** One index for all modules that read notes. */
export function noteIndex(app: Application): NoteIndex {
	// Outside the panel that asks first: what it derives must outlive that panel.
	if (shared?.app !== app) $effect.root(() => void (shared = { app, index: new NoteIndex(app) }));
	return shared!.index;
}

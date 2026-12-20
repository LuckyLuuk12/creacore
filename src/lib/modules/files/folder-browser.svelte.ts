import { SvelteSet } from 'svelte/reactivity';
import type { Application } from '#lib/app/application.svelte.ts';
import { listDir, nativeErrorMessage, type FsEntry } from '#lib/app/native-project.ts';
import { basename, samePath } from '#lib/core/paths/paths.ts';
import { parentFolder, storageRootName } from './folder-path';
import { filesState } from './state.svelte';

export type FolderView = 'details' | 'list' | 'medium' | 'large';
export type FolderSort = 'name' | 'modified' | 'type' | 'size';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const extOf = (name: string) => (name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

/**
 * One folder window of the file explorer: the shown folder with back and
 * forward history, its entries sorted and filtered, and the selection.
 */
export class FolderBrowser {
	path = $state('');
	entries = $state<FsEntry[]>([]);
	loading = $state(false);
	error = $state<string | undefined>(undefined);
	filter = $state('');
	sortBy = $state<FolderSort>('name');
	descending = $state(false);
	readonly selection = new SvelteSet<string>();
	focused = $state<string | undefined>(undefined);
	anchor: string | undefined;
	/** Folders before and after the current one (browser-style history). */
	back = $state<string[]>([]);
	forward = $state<string[]>([]);
	#request = 0;

	constructor(
		private readonly app: Application,
		path: string
	) {
		void this.navigate(path, false);
	}

	/** The folder name; places use their own name ("Internal Storage" rather than "0"). */
	get title(): string {
		return filesState.placeNames[this.path] ?? filesState.deviceNames[this.path] ?? storageRootName(this.path) ?? (basename(this.path) || this.path);
	}

	get view(): FolderView {
		return this.app.settings.get('files.view');
	}

	set view(view: FolderView) {
		void this.app.settings.set('files.view', view);
	}

	/** Entries as shown: filtered by name and sorted, folders first. */
	get rows(): FsEntry[] {
		const needle = this.filter.trim().toLowerCase();
		const list = needle ? this.entries.filter((e) => e.name.toLowerCase().includes(needle)) : [...this.entries];
		const by = this.sortBy;
		const sign = this.descending ? -1 : 1;
		return list.sort((a, b) => {
			if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
			let order = 0;
			if (by === 'modified') order = (a.modified ?? 0) - (b.modified ?? 0);
			else if (by === 'size') order = a.size - b.size;
			else if (by === 'type') order = collator.compare(extOf(a.name), extOf(b.name));
			return sign * (order || collator.compare(a.name, b.name));
		});
	}

	get canUp(): boolean {
		return !!parentFolder(this.path);
	}

	/** Shows `path`; `remember` adds the current folder to the back history. */
	async navigate(path: string, remember = true): Promise<void> {
		if (remember && this.path && !samePath(path, this.path)) {
			this.back = [...this.back, this.path];
			this.forward = [];
		}
		const previous = this.path;
		this.path = path;
		this.filter = '';
		this.selection.clear();
		this.focused = undefined;
		await this.#load();
		// Going up selects the folder just left, like a file manager does.
		const child = this.entries.find((e) => previous && samePath(e.path, previous));
		if (child) this.select(child.path);
	}

	async goBack(): Promise<void> {
		const target = this.back.at(-1);
		if (!target) return;
		this.back = this.back.slice(0, -1);
		this.forward = [this.path, ...this.forward];
		await this.navigate(target, false);
	}

	async goForward(): Promise<void> {
		const [target, ...rest] = this.forward;
		if (!target) return;
		this.forward = rest;
		this.back = [...this.back, this.path];
		await this.navigate(target, false);
	}

	/**
	 * The back button of a phone or mouse: the previous folder, or the parent
	 * once the history is used up. False at the top, where nothing is left.
	 */
	stepBack(): boolean {
		if (this.back.length) {
			void this.goBack();
			return true;
		}
		const parent = parentFolder(this.path);
		if (!parent) return false;
		void this.navigate(parent, false);
		return true;
	}

	async goUp(): Promise<void> {
		const parent = parentFolder(this.path);
		if (parent) await this.navigate(parent);
	}

	/** Reloads the listing, keeping the selection of entries that still exist. */
	async refresh(): Promise<void> {
		const kept = [...this.selection];
		await this.#load();
		this.selection.clear();
		for (const p of kept) if (this.entries.some((e) => e.path === p)) this.selection.add(p);
	}

	async #load(): Promise<void> {
		const request = ++this.#request;
		this.loading = true;
		try {
			const entries = await listDir(this.path, { showHidden: this.app.settings.get('files.showHidden') });
			if (request !== this.#request) return;
			this.entries = entries;
			this.error = undefined;
		} catch (error) {
			if (request !== this.#request) return;
			this.entries = [];
			this.error = nativeErrorMessage(error);
		} finally {
			if (request === this.#request) this.loading = false;
		}
	}

	setSort(by: FolderSort): void {
		if (this.sortBy === by) this.descending = !this.descending;
		else {
			this.sortBy = by;
			this.descending = by === 'modified' || by === 'size';
		}
	}

	// ---- selection ---------------------------------------------------------

	select(path: string, mode: 'replace' | 'toggle' | 'range' = 'replace'): void {
		const rows = this.rows;
		if (mode === 'range' && this.anchor) {
			const a = rows.findIndex((r) => r.path === this.anchor);
			const b = rows.findIndex((r) => r.path === path);
			if (a >= 0 && b >= 0) {
				this.selection.clear();
				for (let i = Math.min(a, b); i <= Math.max(a, b); i++) this.selection.add(rows[i]!.path);
				this.focused = path;
				return;
			}
		}
		if (mode === 'toggle') {
			if (this.selection.has(path)) this.selection.delete(path);
			else this.selection.add(path);
		} else {
			this.selection.clear();
			this.selection.add(path);
		}
		this.focused = path;
		this.anchor = path;
	}

	selectAll(): void {
		for (const r of this.rows) this.selection.add(r.path);
	}

	clearSelection(): void {
		this.selection.clear();
	}

	/** Moves the focus by `delta` rows (with Shift: extends the selection). */
	move(delta: number, extend = false): void {
		const rows = this.rows;
		if (!rows.length) return;
		const index = rows.findIndex((r) => r.path === this.focused);
		const next = rows[Math.max(0, Math.min(rows.length - 1, index < 0 ? 0 : index + delta))]!;
		this.select(next.path, extend ? 'range' : 'replace');
	}

	selectedEntries(): FsEntry[] {
		return this.rows.filter((r) => this.selection.has(r.path));
	}
}

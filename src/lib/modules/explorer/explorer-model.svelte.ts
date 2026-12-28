import { t } from '#lib/i18n/index.ts';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Application } from '#lib/app/application.svelte.ts';
import { listDir, nativeErrorMessage, type FsEntry } from '#lib/app/native-project.ts';
import { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import { basename, dirname, isUnder, join, outermost, samePath } from '#lib/core/paths/paths.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
import { buildRows, type Row, type TreeOptions } from './tree';

export interface EditState {
	kind: 'rename' | 'newFile' | 'newFolder';
	/** Folder the new entry goes into, or the folder containing the renamed entry. */
	parent: string;
	/** Renamed row (rename only). */
	row?: Row;
	value: string;
}

interface ExplorerData {
	/** Expanded folder and group ids per project root. */
	expanded: Record<string, string[]>;
}

/** An extra row for the inline "new file/folder" input. */
export interface InputRow {
	id: '__input__';
	kind: 'input';
	depth: number;
	parent: string;
}

export type DisplayRow = Row | InputRow;

/**
 * State of the explorer tree for the open project: loaded listings,
 * expanded folders (persisted per folder), selection, inline editing and
 * the cut/copy clipboard.
 */
export class ExplorerModel {
	readonly children = new SvelteMap<string, FsEntry[]>();
	readonly expanded = new SvelteSet<string>();
	readonly selection = new SvelteSet<string>();
	focused = $state<string | undefined>(undefined);
	anchor: string | undefined;
	edit = $state<EditState | undefined>(undefined);
	clipboard = $state<{ paths: string[]; cut: boolean } | undefined>(undefined);
	error = $state<string | undefined>(undefined);

	#disposables = new DisposableStore();
	#store: PersistedDocument<ExplorerData>;
	#loading = new Set<string>();
	/** Changed while they were being read. */
	#again = new Set<string>();
	#pending = new Set<string>();
	#refreshTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly app: Application) {
		this.#store = new PersistedDocument<ExplorerData>(app.storage, {
			key: 'explorer',
			version: 1,
			defaults: () => ({ expanded: {} }),
			onError: (error, phase) => app.logs.scoped('explorer').error(`Explorer state ${phase} failed`, error)
		});
		void this.#store.load().then(() => this.#reset());
		this.#disposables.add(app.project.onDidChange(() => this.#reset()));
		this.#disposables.add(app.project.onDidChangeFiles((folders) => this.#scheduleRefresh(folders)));
		this.#disposables.add(
			app.settings.onDidChange(({ keys }) => {
				if (keys.some((k) => k === 'explorer.showHidden' || k === 'explorer.exclude' || k === 'explorer.compactFolders' || k === 'explorer.archivesAsFolders')) this.reload();
			})
		);
	}

	get root(): string | undefined {
		return this.app.project.root;
	}

	get options(): TreeOptions {
		const s = this.app.settings;
		return {
			compactFolders: s.get('explorer.compactFolders'),
			compactSingleFile: s.get('explorer.compactSingleFile'),
			grouping: s.get('explorer.fileGrouping'),
			sortOrder: s.get('explorer.sortOrder'),
			sortBy: s.get('explorer.sortBy')
		};
	}

	/** Visible rows, with the inline input row inserted while creating an entry. */
	get rows(): DisplayRow[] {
		const root = this.root;
		if (!root) return [];
		const rows: DisplayRow[] = buildRows(
			root,
			{ children: (folder) => this.children.get(folder), isExpanded: (id) => this.expanded.has(id) },
			this.options
		);
		const edit = this.edit;
		if (edit && edit.kind !== 'rename') {
			if (samePath(edit.parent, root)) rows.unshift({ id: '__input__', kind: 'input', depth: 0, parent: root });
			else {
				const index = rows.findIndex((r) => r.kind === 'folder' && samePath(r.path, edit.parent));
				const depth = index >= 0 ? (rows[index] as Row).depth + 1 : 0;
				rows.splice(index + 1, 0, { id: '__input__', kind: 'input', depth, parent: edit.parent });
			}
		}
		return rows;
	}

	#reset(): void {
		this.children.clear();
		this.selection.clear();
		this.expanded.clear();
		this.edit = undefined;
		this.error = undefined;
		const root = this.root;
		if (!root) return;
		for (const id of this.#store.value.expanded[root] ?? []) this.expanded.add(id);
		void this.load(root);
	}

	#listOptions() {
		const s = this.app.settings;
		return {
			showHidden: s.get('explorer.showHidden'),
			exclude: s.get('explorer.exclude'),
			root: this.root,
			lookahead: s.get('explorer.compactFolders'),
			archives: s.get('explorer.archivesAsFolders')
		};
	}

	/** Whether `path` lies inside an archive shown as a folder. */
	inArchive(path: string): boolean {
		for (const entries of this.children.values()) {
			for (const e of entries) if (e.archive && isUnder(path, e.path) && !samePath(path, e.path)) return true;
		}
		return false;
	}

	async load(folder: string): Promise<void> {
		// What is being read may already be out of date: read it once more after that.
		if (this.#loading.has(folder)) return void this.#again.add(folder);
		this.#loading.add(folder);
		try {
			const entries = await listDir(folder, this.#listOptions());
			if (this.root && isUnder(folder, this.root)) this.children.set(folder, entries);
			if (this.root && samePath(folder, this.root)) this.error = undefined;
		} catch (error) {
			if (this.root && samePath(folder, this.root)) this.error = nativeErrorMessage(error);
			else this.children.set(folder, []);
		} finally {
			this.#loading.delete(folder);
		}
		if (this.#again.delete(folder)) await this.load(folder);
	}

	/** Reloads every loaded folder. */
	reload(): void {
		for (const folder of [...this.children.keys()]) void this.load(folder);
	}

	#scheduleRefresh(folders: string[]): void {
		for (const f of folders) this.#pending.add(f);
		if (this.#refreshTimer) return;
		this.#refreshTimer = setTimeout(() => {
			this.#refreshTimer = undefined;
			const changed = [...this.#pending];
			this.#pending.clear();
			const reload = [...this.children].filter(([loaded, entries]) => changed.some((c) => isUnder(c, loaded) && this.#shows(loaded, entries, c))).map(([loaded]) => loaded);
			for (const folder of reload) void this.load(folder);
		}, 120);
	}

	/** Whether a change in `folder` can be seen in the listing of `loaded`: in it, or in a compact row. */
	#shows(loaded: string, entries: FsEntry[], folder: string): boolean {
		if (samePath(folder, loaded)) return true;
		const entry = entries.find((e) => isUnder(folder, e.path));
		// A folder with several things in it shows as itself, whatever happens deeper down.
		return !entry || !!entry.onlyChild || !!entry.empty || samePath(folder, entry.path);
	}

	#saveExpanded(): void {
		const root = this.root;
		if (!root) return;
		const ids = [...this.expanded];
		this.#store.update((d) => {
			d.expanded[root] = ids;
		});
	}

	setExpanded(row: Row, expanded: boolean): void {
		if (row.kind === 'file') return;
		if (expanded) {
			this.expanded.add(row.id);
			if (row.kind === 'folder' && !this.children.has(row.path)) void this.load(row.path);
		} else this.expanded.delete(row.id);
		this.#saveExpanded();
	}

	toggle(row: Row): void {
		this.setExpanded(row, !this.expanded.has(row.id));
	}

	/**
	 * Expands every folder and group, loading listings level by level.
	 * Archives shown as folders stay closed, and it stops after `limit`
	 * folders so a huge tree (node_modules) cannot freeze the app.
	 */
	async expandAll(limit = 3000): Promise<void> {
		const root = this.root;
		for (let round = 0; root && root === this.root && this.expanded.size < limit; round++) {
			const closed = this.rows.filter((r): r is Row => r.kind !== 'input' && r.kind !== 'file' && !this.expanded.has(r.id) && !r.entry?.archive && !r.empty);
			if (!closed.length) break;
			const loads: string[] = [];
			for (const row of closed.slice(0, limit - this.expanded.size)) {
				this.expanded.add(row.id);
				if (row.kind === 'folder' && !this.children.has(row.path)) loads.push(row.path);
			}
			// A few listings at a time keeps the file system responsive.
			for (let i = 0; i < loads.length; i += 16) await Promise.all(loads.slice(i, i + 16).map((f) => this.load(f)));
		}
		this.#saveExpanded();
	}

	collapseAll(): void {
		this.expanded.clear();
		this.#saveExpanded();
	}

	/** Expands the folders above `path` and selects it. */
	async reveal(path: string): Promise<void> {
		const root = this.root;
		if (!root || !isUnder(path, root) || samePath(path, root)) return;
		const chain: string[] = [];
		for (let folder = dirname(path); !samePath(folder, root) && isUnder(folder, root); folder = dirname(folder)) chain.unshift(folder);
		for (const folder of chain) {
			this.expanded.add(folder);
			if (!this.children.has(folder)) await this.load(folder);
		}
		this.#saveExpanded();
		this.select(path);
	}

	select(id: string, mode: 'replace' | 'toggle' | 'range' = 'replace'): void {
		if (mode === 'toggle') {
			if (this.selection.has(id)) this.selection.delete(id);
			else this.selection.add(id);
			this.anchor = id;
		} else if (mode === 'range' && this.anchor) {
			const ids = this.rows.filter((r): r is Row => r.kind !== 'input').map((r) => r.id);
			const a = ids.indexOf(this.anchor);
			const b = ids.indexOf(id);
			if (a >= 0 && b >= 0) {
				this.selection.clear();
				for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) this.selection.add(x);
			}
		} else {
			this.selection.clear();
			this.selection.add(id);
			this.anchor = id;
		}
		this.focused = id;
	}

	rowById(id: string | undefined): Row | undefined {
		if (!id) return undefined;
		return this.rows.find((r): r is Row => r.kind !== 'input' && r.id === id);
	}

	/** Paths of the selection; a group stands for all of its files. */
	selectedPaths(): string[] {
		const rows = this.rows.filter((r): r is Row => r.kind !== 'input' && this.selection.has(r.id));
		return rows.flatMap((r) => (r.kind === 'group' ? r.members!.map((m) => m.path) : [r.path]));
	}

	/** Folder that "new file" targets for a row: the folder itself or its parent. */
	targetFolder(row: Row | undefined): string | undefined {
		if (!row) return this.root;
		return row.kind === 'folder' ? row.path : row.parent;
	}

	// ---- editing --------------------------------------------------------------

	startCreate(kind: 'newFile' | 'newFolder', parent = this.targetFolder(this.rowById(this.focused))): void {
		if (!parent) return;
		const row = this.rows.find((r): r is Row => r.kind === 'folder' && samePath(r.path, parent));
		if (row) this.setExpanded(row, true);
		this.edit = { kind, parent, value: '' };
	}

	startRename(row: Row | undefined = this.rowById(this.focused)): void {
		if (!row) return;
		this.select(row.id);
		const name = row.kind === 'group' ? row.name : basename(row.path);
		this.edit = { kind: 'rename', parent: dirname(row.path), row, value: name };
	}

	cancelEdit(): void {
		this.edit = undefined;
	}

	/** Validation message for the current input, if invalid. */
	validate(value: string): string | undefined {
		const edit = this.edit;
		if (!edit) return undefined;
		const name = value.trim();
		if (!name) return 'A name is required';
		if (/[<>:"|?*]/.test(name) || /(^|[\\/])\.\.?([\\/]|$)/.test(name)) return 'This name is not allowed';
		if (edit.kind === 'rename' && edit.row?.kind === 'group') return undefined;
		const existing = this.children.get(edit.parent)?.find((e) => e.name.toLowerCase() === name.toLowerCase());
		const self = edit.kind === 'rename' && edit.row && basename(edit.row.path).toLowerCase() === name.toLowerCase();
		if (existing && !self && !name.includes('/') && !name.includes('\\')) return t(`"${name}" already exists here`);
		return undefined;
	}

	async commitEdit(value: string): Promise<void> {
		const edit = this.edit;
		if (!edit) return;
		const name = value.trim();
		if (this.validate(name)) return;
		this.edit = undefined;
		try {
			if (edit.kind === 'rename' && edit.row) {
				const row = edit.row;
				if (row.kind === 'group') {
					// Renaming a group renames the shared name of all of its files.
					for (const member of row.members ?? []) {
						const to = join(dirname(member.path), name + member.name.slice(row.name.length));
						await this.app.files.rename(member.path, to);
					}
				} else {
					const to = join(dirname(row.path), name);
					const renamed = await this.app.files.rename(row.path, to);
					if (renamed) this.select(to);
				}
			} else {
				const path = join(edit.parent, name);
				await this.app.files.create(path, edit.kind === 'newFolder');
				await this.reveal(path);
				if (edit.kind === 'newFile') void this.app.run('file.openPath', path);
			}
		} catch (error) {
			this.app.notifications.error(edit.kind === 'rename' ? 'Rename failed' : 'Could not create it', nativeErrorMessage(error));
		}
	}

	// ---- clipboard, delete, move -------------------------------------------------------

	setClipboard(paths: string[], cut: boolean): void {
		if (paths.length) this.clipboard = { paths: outermost(paths), cut };
	}

	async paste(target = this.targetFolder(this.rowById(this.focused))): Promise<void> {
		const clip = this.clipboard;
		if (!clip || !target) return;
		try {
			for (const path of clip.paths) {
				const to = join(target, basename(path));
				if (clip.cut) {
					if (samePath(dirname(path), target)) continue;
					await this.app.files.rename(path, to, { participants: false });
				} else await this.app.files.copy(path, to);
			}
			if (clip.cut) this.clipboard = undefined;
		} catch (error) {
			this.app.notifications.error('Paste failed', nativeErrorMessage(error));
		}
	}

	async duplicate(path: string): Promise<void> {
		try {
			const copy = await this.app.files.copy(path, path);
			await this.reveal(copy);
		} catch (error) {
			this.app.notifications.error('Duplicate failed', nativeErrorMessage(error));
		}
	}

	async move(paths: string[], target: string, copy: boolean): Promise<void> {
		try {
			for (const path of outermost(paths)) {
				if (isUnder(target, path)) continue;
				const to = join(target, basename(path));
				if (copy) await this.app.files.copy(path, to);
				else if (!samePath(dirname(path), target)) await this.app.files.rename(path, to, { participants: false });
			}
		} catch (error) {
			this.app.notifications.error(copy ? 'Copy failed' : 'Move failed', nativeErrorMessage(error));
		}
	}

	async delete(paths: string[] = this.selectedPaths(), permanent = false): Promise<void> {
		if (!paths.length) return;
		paths = outermost(paths);
		// Phones and browsers have no trash: deleting is always permanent there.
		permanent ||= isMobile || !isTauri() || paths.some((p) => this.inArchive(p));
		const names = paths.length === 1 ? `"${basename(paths[0]!)}"` : t(`${paths.length} items`);
		if (this.app.settings.get('explorer.confirmDelete') || permanent) {
			const choice = await this.app.dialogs.confirm({
				title: permanent ? `Permanently delete ${names}?` : `Move ${names} to the trash?`,
				message: permanent ? 'This cannot be undone.' : 'You can restore them from the trash.',
				buttons: [
					{ id: 'delete', label: permanent ? 'Delete Permanently' : 'Move to Trash', kind: 'danger' },
					{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'cancel'
			});
			if (choice !== 'delete') return;
		}
		try {
			await this.app.files.delete(paths, permanent);
			for (const p of paths) this.selection.delete(p);
		} catch (error) {
			this.app.notifications.error('Delete failed', nativeErrorMessage(error));
		}
	}

	flush(): Promise<void> {
		return this.#store.flush();
	}

	dispose(): void {
		if (this.#refreshTimer) clearTimeout(this.#refreshTimer);
		void this.#store.flush();
		this.#disposables.dispose();
	}
}

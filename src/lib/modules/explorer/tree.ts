import type { FsEntry } from '#lib/app/native-project.ts';
import { extname, stem } from '#lib/core/paths/paths.ts';

export type Grouping = 'off' | 'extension' | 'prefix';
export type SortOrder = 'foldersFirst' | 'mixed' | 'filesFirst';
export type SortBy = 'name' | 'type' | 'modified';

export interface TreeOptions {
	/** Show a chain of folders that each hold one folder as one row: `src/lib/utils`. */
	compactFolders: boolean;
	/** Also fold a single file at the end of such a chain into the row: `docs/guide/intro.md`. */
	compactSingleFile: boolean;
	/**
	 * Group files of one folder that share a name:
	 * - `extension`: same name, different extension (`index.css`, `index.html`, `index.js` → `index`);
	 * - `prefix`: same text before the first dot (`App.svelte`, `App.test.ts` → `App`).
	 */
	grouping: Grouping;
	sortOrder: SortOrder;
	sortBy: SortBy;
}

export interface Segment {
	name: string;
	path: string;
}

export interface Row {
	/** Unique key; equals `path` except for groups. */
	id: string;
	kind: 'folder' | 'file' | 'group';
	depth: number;
	/** Display name; joined segments for compact rows. */
	name: string;
	/** Target of the row: the deepest folder of a chain, or the file. */
	path: string;
	/** Folder that contains the row (for "new file here" and drops). */
	parent: string;
	/** Parts of a compact row, outermost first. */
	segments?: Segment[];
	entry?: FsEntry;
	expanded?: boolean;
	/** Folder known to have no visible entries. */
	empty?: boolean;
	/** Expanded folder whose listing has not been loaded yet. */
	loading?: boolean;
	/** Files of a group. */
	members?: FsEntry[];
	/** Suffixes of the members after the group name, e.g. `.css`. */
	suffixes?: string[];
}

export interface TreeSource {
	/** Loaded listing of a folder, or undefined when not loaded yet. */
	children(folder: string): FsEntry[] | undefined;
	isExpanded(id: string): boolean;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareEntries(a: FsEntry, b: FsEntry, options: Pick<TreeOptions, 'sortOrder' | 'sortBy'>): number {
	if (options.sortOrder !== 'mixed' && a.isDir !== b.isDir) {
		const foldersFirst = options.sortOrder === 'foldersFirst';
		return a.isDir === foldersFirst ? -1 : 1;
	}
	if (options.sortBy === 'modified') {
		const diff = (b.modified ?? 0) - (a.modified ?? 0);
		if (diff !== 0) return diff;
	}
	if (options.sortBy === 'type' && !a.isDir && !b.isDir) {
		const diff = collator.compare(extname(a.name), extname(b.name));
		if (diff !== 0) return diff;
	}
	return collator.compare(a.name, b.name);
}

export function groupKey(name: string, grouping: Grouping): string | undefined {
	if (grouping === 'off' || name.startsWith('.')) return undefined;
	if (grouping === 'extension') return name.includes('.') ? stem(name) : undefined;
	const dot = name.indexOf('.');
	return dot > 0 ? name.slice(0, dot) : undefined;
}

export function groupId(folder: string, key: string): string {
	return `group:${folder}|${key}`;
}

/** Flattens the visible tree under `root` into rows, depth first. */
export function buildRows(root: string, source: TreeSource, options: TreeOptions): Row[] {
	const rows: Row[] = [];
	addChildren(rows, root, 0, source, options);
	return rows;
}

function addChildren(rows: Row[], folder: string, depth: number, source: TreeSource, options: TreeOptions): void {
	const entries = source.children(folder);
	if (!entries) return;

	// Group files by name; a group needs at least two files.
	const groups = new Map<string, FsEntry[]>();
	for (const entry of entries) {
		if (entry.isDir) continue;
		const key = groupKey(entry.name, options.grouping);
		if (key === undefined) continue;
		groups.set(key, [...(groups.get(key) ?? []), entry]);
	}
	for (const [key, members] of groups) if (members.length < 2) groups.delete(key);

	type Item = { entry: FsEntry; group?: { key: string; members: FsEntry[] } };
	const items: Item[] = [];
	const grouped = new Set<string>();
	for (const entry of entries) {
		const key = entry.isDir ? undefined : groupKey(entry.name, options.grouping);
		const members = key !== undefined ? groups.get(key) : undefined;
		if (key !== undefined && members) {
			if (grouped.has(key)) continue;
			grouped.add(key);
			// The group sorts like a file named after its key.
			items.push({ entry: { ...members[0]!, name: key }, group: { key, members } });
		} else items.push({ entry });
	}
	items.sort((a, b) => compareEntries(a.entry, b.entry, options));

	for (const item of items) {
		if (item.group) addGroup(rows, folder, depth, item.group.key, item.group.members, source, options);
		else if (item.entry.isDir) addFolder(rows, folder, depth, item.entry, source, options);
		else rows.push({ id: item.entry.path, kind: 'file', depth, name: item.entry.name, path: item.entry.path, parent: folder, entry: item.entry });
	}
}

function addGroup(rows: Row[], folder: string, depth: number, key: string, members: FsEntry[], source: TreeSource, options: TreeOptions) {
	const sorted = [...members].sort((a, b) => collator.compare(a.name, b.name));
	const id = groupId(folder, key);
	const expanded = source.isExpanded(id);
	rows.push({
		id,
		kind: 'group',
		depth,
		name: key,
		path: sorted[0]!.path,
		parent: folder,
		expanded,
		members: sorted,
		suffixes: sorted.map((m) => m.name.slice(key.length))
	});
	if (!expanded) return;
	for (const member of sorted) {
		rows.push({ id: member.path, kind: 'file', depth: depth + 1, name: member.name, path: member.path, parent: folder, entry: member });
	}
}

function addFolder(rows: Row[], parent: string, depth: number, entry: FsEntry, source: TreeSource, options: TreeOptions) {
	const segments: Segment[] = [{ name: entry.name, path: entry.path }];
	let deepest = entry;
	if (options.compactFolders) {
		while (deepest.onlyChild?.isDir && !deepest.onlyChild.isSymlink) {
			deepest = deepest.onlyChild;
			segments.push({ name: deepest.name, path: deepest.path });
		}
		const file = deepest.onlyChild;
		if (options.compactSingleFile && file && !file.isDir) {
			segments.push({ name: file.name, path: file.path });
			rows.push({
				id: file.path,
				kind: 'file',
				depth,
				name: segments.map((s) => s.name).join('/'),
				path: file.path,
				parent: deepest.path,
				segments,
				entry: file
			});
			return;
		}
	}
	const expanded = source.isExpanded(deepest.path);
	const loaded = source.children(deepest.path);
	rows.push({
		id: deepest.path,
		kind: 'folder',
		depth,
		name: segments.map((s) => s.name).join('/'),
		path: deepest.path,
		parent,
		segments: segments.length > 1 ? segments : undefined,
		entry: deepest,
		expanded,
		empty: deepest.empty || (loaded !== undefined && loaded.length === 0),
		loading: expanded && loaded === undefined
	});
	if (expanded) addChildren(rows, deepest.path, depth + 1, source, options);
}

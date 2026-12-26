import { isTauri } from '#lib/core/platform/platform.ts';
import { join } from '#lib/core/paths/paths.ts';
import { listFiles, readBytes, statPath } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';

/** A folder with everything in it. */
export interface FolderSize {
	name: string;
	size: number;
	files: number;
	folders: FolderSize[];
}
export interface SizedFile {
	path: string;
	size: number;
}
export interface Usage {
	tree: FolderSize;
	largest: SizedFile[];
	/** Folders that could not be read. */
	unreadable: number;
	cancelled: boolean;
}
export interface DuplicateGroup {
	size: number;
	files: { path: string; modified?: number }[];
}
export interface Duplicates {
	groups: DuplicateGroup[];
	cancelled: boolean;
}
export interface ScanProgress {
	/** Files looked at so far. */
	files: number;
	/** Part of the comparing that is done, from 0 to 1. */
	fraction?: number;
}

/** Folder sizes from a list of files with "/" paths. */
export function buildUsage(name: string, files: readonly { path: string; size: number }[], top = 200): Omit<Usage, 'unreadable' | 'cancelled'> {
	const tree: FolderSize = { name, size: 0, files: 0, folders: [] };
	const index = new Map<string, FolderSize>([['', tree]]);
	const folder = (path: string): FolderSize => {
		const known = index.get(path);
		if (known) return known;
		const cut = path.lastIndexOf('/');
		const made: FolderSize = { name: path.slice(cut + 1), size: 0, files: 0, folders: [] };
		index.set(path, made);
		folder(cut < 0 ? '' : path.slice(0, cut)).folders.push(made);
		return made;
	};
	for (const f of files) {
		let dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
		folder(dir);
		for (;;) {
			const node = folder(dir);
			node.size += f.size;
			node.files++;
			if (!dir) break;
			dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
		}
	}
	for (const node of index.values()) node.folders.sort((a, b) => b.size - a.size);
	return { tree, largest: [...files].sort((a, b) => b.size - a.size).slice(0, top) };
}

async function native<T>(command: string, args: Record<string, unknown>, signal: AbortSignal, onProgress?: (p: ScanProgress) => void): Promise<T> {
	const { invoke, Channel } = await import('#lib/core/platform/backend.ts');
	const id = crypto.randomUUID();
	const progress = new Channel<ScanProgress>();
	progress.onmessage = (p) => onProgress?.(p);
	const cancel = () => void invoke('search_cancel', { id });
	signal.addEventListener('abort', cancel, { once: true });
	try {
		return await invoke<T>(command, { id, progress, ...args });
	} finally {
		signal.removeEventListener('abort', cancel);
	}
}

async function sizes(root: string, exclude: string[], signal: AbortSignal, onProgress?: (p: ScanProgress) => void) {
	if (isRemotePath(root)) throw new Error('Folders of other devices cannot be measured');
	const { files } = await listFiles(root, { showHidden: true, exclude }, 200_000);
	const out: { path: string; size: number; modified?: number }[] = [];
	for (let i = 0; i < files.length && !signal.aborted; i += 32) {
		const batch = files.slice(i, i + 32);
		const stats = await Promise.all(batch.map((f) => statPath(join(root, f)).catch(() => null)));
		stats.forEach((s, j) => s && out.push({ path: batch[j]!, size: s.size, modified: s.modified }));
		onProgress?.({ files: out.length });
	}
	return out;
}

export async function measure(root: string, signal: AbortSignal, onProgress?: (p: ScanProgress) => void): Promise<Usage> {
	if (isTauri() && !isRemotePath(root)) return native<Usage>('folder_usage', { root }, signal, onProgress);
	const usage = buildUsage(root, await sizes(root, [], signal, onProgress));
	return { ...usage, largest: usage.largest.map((f) => ({ ...f, path: join(root, f.path) })), unreadable: 0, cancelled: signal.aborted };
}

/** Folders that hold copies on purpose. */
const SKIPPED = ['.git', 'node_modules', 'target'];

/** Files with exactly the same contents, the largest waste first. */
export async function findDuplicates(root: string, options: { minSize: number; extensions?: string[] }, signal: AbortSignal, onProgress?: (p: ScanProgress) => void): Promise<Duplicates> {
	const extensions = options.extensions ?? [];
	if (isTauri() && !isRemotePath(root)) return native<Duplicates>('folder_duplicates', { root, minSize: options.minSize, extensions, skip: SKIPPED }, signal, onProgress);
	const files = (await sizes(root, SKIPPED.map((s) => `**/${s}`), signal, onProgress)).filter(
		(f) => f.size >= Math.max(1, options.minSize) && (!extensions.length || extensions.includes(f.path.split('.').at(-1)!.toLowerCase()))
	);
	const bySize = Map.groupBy(files, (f) => f.size);
	const candidates = [...bySize.values()].filter((g) => g.length > 1);
	const total = candidates.reduce((n, g) => n + g.length, 0);
	const groups: DuplicateGroup[] = [];
	let done = 0;
	for (const group of candidates) {
		const hashes = new Map<string, DuplicateGroup['files']>();
		for (const f of group) {
			if (signal.aborted) return { groups, cancelled: true };
			const path = join(root, f.path);
			const bytes = await readBytes(path).catch(() => undefined);
			onProgress?.({ files: files.length, fraction: ++done / total });
			if (!bytes) continue;
			const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).join();
			hashes.set(hash, [...(hashes.get(hash) ?? []), { path, modified: f.modified }]);
		}
		for (const same of hashes.values()) if (same.length > 1) groups.push({ size: group[0]!.size, files: same });
	}
	groups.sort((a, b) => b.size * (b.files.length - 1) - a.size * (a.files.length - 1));
	return { groups, cancelled: false };
}

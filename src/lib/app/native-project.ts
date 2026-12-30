/**
 * Native file system, git and converter calls for project folders.
 *
 * In a browser (the web version, docs/decisions/0044) files live in the
 * browser's storage or in folders the person picked (web-fs.ts). During
 * development and in tests a small in-memory demo folder (demo-fs.ts) is
 * available too. Git and conversion need the desktop app.
 */
import { isTauri } from '#lib/core/platform/platform.ts';
import { RAW_EXTENSIONS, rawPreview } from '#lib/core/media/raw.ts';
import { basename, extname, join } from '#lib/core/paths/paths.ts';
import {
	isRemotePath,
	remoteCreate,
	remoteDelete,
	remoteList,
	remoteReadBytes,
	remoteRename,
	remoteStat,
	remoteUnsupported,
	remoteWriteBytes
} from './remote-fs';
import * as web from './web-fs';

export const DEMO_ROOT = '/demo-project';

/** The in-memory demo folder (development and tests only). */
function isDemo(path: string): boolean {
	return import.meta.env.DEV && (path === DEMO_ROOT || path.startsWith(`${DEMO_ROOT}/`));
}

async function demoFs() {
	return (await import('./demo-fs')).demo;
}

/** Turns PNG bytes into the format of `path`'s extension (the browser's own encoders). */
async function encodeFor(path: string, png: Uint8Array): Promise<Uint8Array> {
	const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
	const type = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : undefined;
	if (!type) {
		if (ext !== 'png') throw new Error(`Saving .${ext} images needs the desktop app. Save it as PNG, JPEG or WebP.`);
		return png;
	}
	const bitmap = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
	bitmap.close();
	const blob = await canvas.convertToBlob({ type, quality: 0.92 });
	return new Uint8Array(await blob.arrayBuffer());
}

export interface FsEntry {
	name: string;
	path: string;
	isDir: boolean;
	isSymlink: boolean;
	size: number;
	modified?: number;
	/** Folder without visible entries (only with `lookahead`). */
	empty?: boolean;
	/** The only visible entry of a folder, recursively (only with `lookahead`). */
	onlyChild?: FsEntry;
	/** A zip-based archive listed as a folder (see `ListOptions.archives`). */
	archive?: boolean;
}

export interface ListOptions {
	showHidden?: boolean;
	exclude?: string[];
	root?: string;
	lookahead?: boolean;
	/** Extensions of zip-based archives to list as folders; their contents are read-only. */
	archives?: string[];
}

async function invoke<T>(command: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }): Promise<T> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<T>(command, args, options);
}

/** Message of an error thrown by a native command (`{kind, message}`) or anything else. */
export function nativeErrorMessage(error: unknown): string {
	if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
	return String(error);
}

/** Whether something ended because the person stopped it, which is not a failure to report. */
export function wasCancelled(error: unknown): boolean {
	return !!error && typeof error === 'object' && 'kind' in error && error.kind === 'cancelled';
}

export async function pickFolder(title = 'Open Folder'): Promise<string | undefined> {
	if (!isTauri()) return web.pickWebFolder();
	const { open } = await import('@tauri-apps/plugin-dialog');
	const result = await open({ title, directory: true, multiple: false });
	return typeof result === 'string' ? result : undefined;
}

export function listDir(path: string, options: ListOptions = {}): Promise<FsEntry[]> {
	if (isRemotePath(path)) return remoteList(path, options.showHidden);
	if (!isTauri()) return isDemo(path) ? demoFs().then((d) => d.list(path, options)) : web.list(path, options);
	return invoke('fs_list_dir', { path, options });
}

/** Root-relative paths (with "/") of all files under `root`, minus excluded folders. */
export function listFiles(root: string, options: ListOptions = {}, limit = 50_000): Promise<{ files: string[]; truncated: boolean }> {
	if (isRemotePath(root)) return Promise.resolve({ files: [], truncated: false });
	if (!isTauri()) return isDemo(root) ? demoFs().then((d) => d.listFiles(root, options)) : web.listFiles(root, options, limit);
	const id = ++searches;
	const same = listings.get(root) ?? new Set();
	listings.set(root, same.add(id));
	return invoke<{ files: string[]; truncated: boolean }>('fs_list_files', { root, options, limit, id }).finally(() => {
		same.delete(id);
		if (!same.size) listings.delete(root);
	});
}

let searches = 0;
/** Running `listFiles` by folder. */
const listings = new Map<string, Set<number>>();

/** Ends every `listFiles` of a folder that is being closed; they answer with what they have. */
export function stopListing(root: string): void {
	for (const id of listings.get(root) ?? []) void invoke('fs_find_stop', { id }).catch(() => undefined);
}

export interface FoundFile {
	/** Relative to the folder, with "/". */
	path: string;
	size: number;
	modified?: number;
}

/**
 * Looks for files with one of `extensions` under `root` and hands them over
 * as they are found, so that even a whole disk shows something at once.
 * `done` tells whether there were more than `limit`.
 */
export function findFiles(
	root: string,
	extensions: string[],
	options: ListOptions & { skipSystem?: boolean; limit?: number },
	onFound: (files: FoundFile[], folders: number) => void
): { done: Promise<boolean>; stop: () => void } {
	const { skipSystem = true, limit = 200_000, ...list } = options;
	let going = true;
	const hand = (files: FoundFile[], folders: number) => {
		if (going) onFound(files, folders);
		return going;
	};
	const stop = () => void (going = false);
	if (isRemotePath(root)) return { done: Promise.resolve(false), stop };
	if (!isTauri()) {
		const done = isDemo(root)
			? demoFs().then((d) => {
					const files = d.listFiles(root, list).files.filter((f) => extensions.includes(f.slice(f.lastIndexOf('.') + 1).toLowerCase()));
					hand(files.map((path) => ({ path, size: d.readBytes(`${root}/${path}`).byteLength })), 1);
					return false;
				})
			: web.findFiles(root, extensions, list, limit, hand);
		return { done, stop };
	}
	const id = ++searches;
	const done = import('#lib/core/platform/backend.ts').then(({ invoke, Channel }) => {
		const found = new Channel<{ files: FoundFile[]; folders: number }>((batch) => void hand(batch.files, batch.folders));
		return invoke<boolean>('fs_find_files', { root, options: list, extensions, skipSystem, limit, id, found });
	});
	return {
		done,
		stop: () => {
			stop();
			void invoke('fs_find_stop', { id }).catch(() => undefined);
		}
	};
}

/** As the desktop app reads text: anything else than UTF-8 is refused, as saving it again would damage the file. */
function decodeText(bytes: ArrayBuffer | Uint8Array): string {
	try {
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
	} catch {
		throw new Error('file is not UTF-8 text');
	}
}

/** Reads a text file. */
export async function readText(path: string): Promise<string> {
	if (isRemotePath(path)) return decodeText(await remoteReadBytes(path));
	if (!isTauri()) return isDemo(path) ? (await demoFs()).readText(path) : decodeText(await web.readBytes(path));
	return invoke('file_read_text', { path });
}

export async function writeText(path: string, contents: string): Promise<void> {
	if (isRemotePath(path)) return remoteWriteBytes(path, new TextEncoder().encode(contents));
	if (!isTauri()) return isDemo(path) ? (await demoFs()).writeText(path, contents) : web.writeBytes(path, new TextEncoder().encode(contents));
	return invoke('file_write_text', { path, contents });
}

/** Bytes of an image the webview can display (other formats arrive as PNG). */
export async function readImage(path: string): Promise<ArrayBuffer> {
	if (RAW_EXTENSIONS.includes(extname(path))) {
		const jpeg = rawPreview(new Uint8Array(await readBytes(path)));
		if (!jpeg) throw new Error('This RAW file has no photo in it that can be shown');
		return jpeg.buffer as ArrayBuffer;
	}
	if (isRemotePath(path)) return remoteReadBytes(path);
	if (!isTauri()) return isDemo(path) ? (await demoFs()).readBytes(path) : web.readBytes(path);
	return invoke<ArrayBuffer>('image_read', { path });
}

/** Writes raw bytes to a file, replacing it atomically. */
export async function writeBytes(path: string, bytes: Uint8Array): Promise<void> {
	if (isRemotePath(path)) return remoteWriteBytes(path, bytes);
	if (!isTauri()) return isDemo(path) ? (await demoFs()).writeBytes(path, bytes) : web.writeBytes(path, bytes);
	await invoke('file_write_bytes', bytes, { headers: { 'x-path': encodeURIComponent(path) } });
}

/** A file that is written in parts, at any place in it (recordings). */
export interface FileStream {
	write(position: number, bytes: Uint8Array): Promise<void>;
	close(): Promise<void>;
	/** Stops writing and leaves nothing behind where that is possible. */
	abort(): Promise<void>;
}

export async function openStream(path: string): Promise<FileStream> {
	if (isRemotePath(path) || isDemo(path)) throw remoteUnsupported('Recording');
	if (!isTauri()) return web.openStream(path);
	const send = (position: number, bytes: Uint8Array, create = false) =>
		invoke<void>('file_write_part', bytes, { headers: { 'x-path': encodeURIComponent(path), 'x-position': String(position), 'x-create': create ? '1' : '0' } });
	await send(0, new Uint8Array(), true);
	return { write: (position, bytes) => send(position, bytes), close: async () => {}, abort: async () => {} };
}

/** Raw bytes of a file (also inside a browsed archive). */
export async function readBytes(path: string): Promise<ArrayBuffer> {
	if (isRemotePath(path)) return remoteReadBytes(path);
	if (!isTauri()) return isDemo(path) ? (await demoFs()).readBytes(path) : web.readBytes(path);
	return invoke<ArrayBuffer>('file_read_bytes', { path });
}

/** The first `length` bytes of a file (at most 64 KiB), without reading the rest. */
export async function readHead(path: string, length: number): Promise<Uint8Array> {
	if (isRemotePath(path)) return new Uint8Array(await remoteReadBytes(path, Math.min(length, 64 * 1024)));
	if (!isTauri()) return new Uint8Array(isDemo(path) ? (await demoFs()).readBytes(path).slice(0, length) : await web.readBytes(path, length));
	return new Uint8Array(await invoke<ArrayBuffer>('file_read_head', { path, length }));
}

/** Up to 4 MiB of a file from a place in it; less at its end. */
export async function readPart(path: string, position: number, length: number): Promise<Uint8Array> {
	if (isRemotePath(path)) return new Uint8Array(await remoteReadBytes(path, length, position));
	if (!isTauri()) return new Uint8Array(isDemo(path) ? (await demoFs()).readBytes(path).slice(position, position + length) : await (await web.fileOf(path)).slice(position, position + length).arrayBuffer());
	return new Uint8Array(await invoke<ArrayBuffer>('file_read_part', { path, position, length }));
}

/** Writes bytes over those that are in a file; its size stays. */
export async function patchFile(path: string, patches: { position: number; bytes: Uint8Array }[]): Promise<void> {
	if (isTauri() && !isRemotePath(path)) return invoke('file_patch', { path, patches: patches.map((p) => ({ position: p.position, bytes: [...p.bytes] })) });
	const all = new Uint8Array(await readBytes(path));
	for (const { position, bytes } of patches) {
		if (position + bytes.length > all.length) throw new Error('The file is shorter than it was');
		all.set(bytes, position);
	}
	await writeBytes(path, all);
}

/** Makes a zip file of files and folders. */
export async function compress(paths: string[], to: string): Promise<void> {
	if ([to, ...paths].some(isRemotePath)) throw remoteUnsupported('Making zip files');
	if (isTauri()) return invoke('archive_create', { paths, to });
	const files: { name: string; bytes: () => Promise<Uint8Array> }[] = [];
	const add = async (path: string, name: string): Promise<void> => {
		const entry = await statPath(path);
		if (!entry?.isDir) return void files.push({ name, bytes: async () => new Uint8Array(await readBytes(path)) });
		for (const child of await listDir(path, { showHidden: true })) await add(child.path, `${name}/${child.name}`);
	};
	for (const path of paths) await add(path, basename(path));
	const { zip } = await import('#lib/modules/resource-pack/zip.ts');
	await writeBytes(to, new Uint8Array(await (await zip(files)).arrayBuffer()));
}

/** Unpacks an archive into a new folder. The web version only knows zip files. */
export async function extractArchive(path: string, to: string): Promise<void> {
	if (isRemotePath(path) || isRemotePath(to)) throw remoteUnsupported('Extracting');
	if (isTauri()) return invoke('archive_extract', { path, to });
	const { unzip } = await import('#lib/modules/vscode/unzip.ts');
	const files = await unzip(new Uint8Array(await readBytes(path)));
	await createPath(to, true);
	for (const [name, bytes] of files) {
		const parts = name.split(/[\\/]/).filter((p) => p && p !== '.');
		if (parts.length && !parts.includes('..') && !/[\\/]$/.test(name)) await writeBytes(`${to}/${parts.join('/')}`, bytes);
	}
}

/**
 * Converts an Office file to PDF with LibreOffice (cached) and returns the
 * PDF's path. Fails with a readable message when LibreOffice is missing.
 */
export async function officePreview(path: string): Promise<string> {
	if (isRemotePath(path)) throw remoteUnsupported('Office previews');
	if (!isTauri()) throw new Error('Office files are converted with LibreOffice in the desktop app.');
	return invoke<string>('office_preview', { path });
}

/** Opens a file with the program the system associates with it. */
export async function openInDefaultApp(path: string): Promise<void> {
	if (isRemotePath(path)) throw remoteUnsupported('Opening in another program');
	if (!isTauri()) throw new Error('Opening files in other programs needs the desktop app.');
	await invoke('open_in_default_app', { path });
}

/** A stored undo history (see `UndoHistoryStore`), or undefined when there is none. */
export async function historyRead(key: string): Promise<Uint8Array | undefined> {
	if (!isTauri()) return browserHistory('get', key);
	const bytes = new Uint8Array(await invoke<ArrayBuffer>('history_read', { key }));
	return bytes.byteLength ? bytes : undefined;
}

export async function historyWrite(key: string, bytes: Uint8Array): Promise<void> {
	if (!isTauri()) return void (await browserHistory('put', key, bytes));
	await invoke('history_write', bytes, { headers: { 'x-key': key } });
}

export async function historyDelete(key: string): Promise<void> {
	if (!isTauri()) return void (await browserHistory('delete', key));
	await invoke('history_delete', { key });
}

/** Deletes histories not written for `days` days. */
export async function historyPrune(days: number): Promise<void> {
	if (!isTauri()) return;
	await invoke('history_prune', { maxAgeDays: days });
}

/** In a browser: histories in IndexedDB (too large for localStorage). */
function browserHistory(op: 'get' | 'put' | 'delete', key: string, bytes?: Uint8Array): Promise<Uint8Array | undefined> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open('creacore-history', 1);
		open.onupgradeneeded = () => open.result.createObjectStore('blobs');
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const store = open.result.transaction('blobs', op === 'get' ? 'readonly' : 'readwrite').objectStore('blobs');
			const request = op === 'get' ? store.get(key) : op === 'put' ? store.put(bytes, key) : store.delete(key);
			request.onsuccess = () => resolve(op === 'get' ? (request.result as Uint8Array | undefined) : undefined);
			request.onerror = () => reject(request.error);
		};
	});
}

/** Writes PNG bytes to `path`, converted to the format of its extension. */
export async function writeImage(path: string, png: Uint8Array): Promise<void> {
	if (isRemotePath(path)) {
		if (!/\.png$/i.test(path)) throw remoteUnsupported('Saving this image format');
		return remoteWriteBytes(path, png);
	}
	if (!isTauri()) return isDemo(path) ? (await demoFs()).writeBytes(path, png) : web.writeBytes(path, await encodeFor(path, png));
	await invoke('image_write', png, { headers: { 'x-path': encodeURIComponent(path) } });
}

/**
 * Writes a file's contents into `folder` under `name` (or a free "name copy"
 * variant), or into a fresh folder in the app's cache when no folder is
 * given. For dropped files whose path the webview does not reveal. Returns
 * the path written.
 */
export async function importBytes(bytes: Uint8Array, name: string, folder?: string): Promise<string> {
	if (!isTauri()) return folder && isDemo(folder) ? (await demoFs()).importBytes(bytes, name, folder) : web.importBytes(bytes, name, folder);
	const headers: Record<string, string> = { 'x-name': encodeURIComponent(name) };
	if (folder) headers['x-folder'] = encodeURIComponent(folder);
	return invoke('fs_import_bytes', bytes, { headers });
}

/** `name` in `folder`, or "name 2", "name 3"... when taken. */
export async function freePath(folder: string, name: string): Promise<string> {
	const dot = name.lastIndexOf('.');
	const stem = dot > 0 ? name.slice(0, dot) : name;
	const ext = dot > 0 ? name.slice(dot) : '';
	for (let i = 1; ; i++) {
		const path = join(folder, i === 1 ? name : `${stem} ${i}${ext}`);
		if (!(await statPath(path).catch(() => null))) return path;
	}
}

export function statPath(path: string): Promise<FsEntry | null> {
	if (isRemotePath(path)) return remoteStat(path);
	if (!isTauri()) return isDemo(path) ? demoFs().then((d) => d.stat(path)) : web.stat(path);
	return invoke('fs_stat', { path });
}

export function createPath(path: string, dir: boolean): Promise<void> {
	if (isRemotePath(path)) return remoteCreate(path, dir);
	if (!isTauri()) return isDemo(path) ? demoFs().then((d) => d.create(path, dir)) : web.create(path, dir);
	return invoke('fs_create', { path, dir });
}

/** Makes a folder, and those above it, unless it is there. */
export async function ensureFolder(path: string): Promise<void> {
	if (!(await statPath(path).catch(() => null))) await createPath(path, true);
}

export function renamePath(from: string, to: string): Promise<void> {
	if (isRemotePath(from) || isRemotePath(to)) return remoteRename(from, to);
	if (!isTauri()) return isDemo(from) ? demoFs().then((d) => d.rename(from, to)) : web.rename(from, to);
	return invoke('fs_rename', { from, to });
}

/** Copies to `to`, or to a free "name copy" variant of it. Returns the path used. */
export function copyPath(from: string, to: string): Promise<string> {
	if (isRemotePath(from) || isRemotePath(to)) return Promise.reject(remoteUnsupported('Copying'));
	if (!isTauri()) return isDemo(from) ? demoFs().then((d) => d.copy(from, to)) : web.copy(from, to);
	return invoke('fs_copy', { from, to });
}

export function deletePaths(paths: string[], permanent: boolean): Promise<void> {
	if (paths.some(isRemotePath)) {
		if (!paths.every(isRemotePath)) return Promise.reject(new Error('Delete files on another device separately.'));
		return remoteDelete(paths);
	}
	if (!isTauri()) return paths.some(isDemo) ? demoFs().then((d) => d.remove(paths)) : web.remove(paths);
	return invoke('fs_delete', { paths, permanent });
}

/** Watches a folder recursively; `listener` gets the folders whose listing may have changed. */
export async function watchProject(root: string, listener: (folders: string[]) => void): Promise<() => void> {
	if (isRemotePath(root)) return () => {};
	if (!isTauri()) {
		if (!isDemo(root)) return web.watch(root, listener);
		const demo = await demoFs();
		demo.listener = listener;
		return () => (demo.listener = undefined);
	}
	const { listen } = await import('@tauri-apps/api/event');
	const unlisten = await listen<{ root: string; folders: string[] }>('project://changed', (event) => {
		if (event.payload.root === root) listener(event.payload.folders);
	});
	try {
		await invoke('project_watch', { root });
	} catch (error) {
		unlisten();
		throw error;
	}
	return () => {
		unlisten();
		void invoke('project_unwatch').catch(() => undefined);
	};
}

// ---- git --------------------------------------------------------------------------

export interface GitInfo {
	gitVersion?: string | null;
	root?: string | null;
	/** Why git does not want to use the repository that is there. */
	problem?: string | null;
}

export interface GitChange {
	path: string;
	origPath?: string | null;
	/** Staged status: M, A, D, R, C, T, U or '.'. */
	index: string;
	/** Working tree status: M, D, T, U, '?' or '.'. */
	worktree: string;
	conflict: boolean;
}

export interface GitStatus {
	branch?: string | null;
	head?: string | null;
	upstream?: string | null;
	ahead: number;
	behind: number;
	changes: GitChange[];
	/** Ignored files and folders (a folder stands for everything in it). */
	ignored: string[];
}

export interface GitBranch {
	name: string;
	remote: boolean;
	current: boolean;
	upstream?: string | null;
}

export interface GitCommit {
	hash: string;
	subject: string;
	author: string;
	date: number;
}

export interface GitFileCommit extends GitCommit {
	/** The file's path in that commit (it may have been renamed since), relative to the repository. */
	path: string;
}

export interface GitBlameLine {
	hash: string;
	author: string;
	date: number;
	summary: string;
	text: string;
}

export type GitRemoteAction =
	/** On a timer: never starts programs the repository itself names. */
	| 'autoFetch'
	| 'fetch'
	| 'pull'
	| 'pullRebase'
	| 'push'
	| 'publish'
	| 'checkout'
	| 'createBranch'
	| 'init'
	| 'stash'
	| 'stashPop';

/** Git in the browser (`web-git.ts`), loaded on first use. */
const webGit = () => import('./web-git').then((m) => m.webGit);
const viaWeb = <T>(run: (g: Awaited<ReturnType<typeof webGit>>) => Promise<T>) => webGit().then(run);

export const git = {
	/** The desktop app runs git; the web version has isomorphic-git (local work only). */
	available: () => true,
	info: (path: string) => (isTauri() ? invoke<GitInfo>('git_info', { path }) : viaWeb((g) => g.info(path))),
	/** Repositories in the subfolders of a folder, at most `depth` levels down. */
	repositories: (path: string, depth: number) => (isTauri() ? invoke<string[]>('git_repositories', { path, depth }) : viaWeb((g) => g.repositories(path, depth))),
	status: (root: string) => (isTauri() ? invoke<GitStatus>('git_status', { root }) : viaWeb((g) => g.status(root))),
	stage: (root: string, paths: string[]) => (isTauri() ? invoke<void>('git_stage', { root, paths }) : viaWeb((g) => g.stage(root, paths))),
	unstage: (root: string, paths: string[]) => (isTauri() ? invoke<void>('git_unstage', { root, paths }) : viaWeb((g) => g.unstage(root, paths))),
	discard: (root: string, tracked: string[], untracked: string[]) =>
		isTauri() ? invoke<void>('git_discard', { root, tracked, untracked }) : viaWeb((g) => g.discard(root, tracked, untracked)),
	commit: (root: string, message: string, options: { amend?: boolean; all?: boolean } = {}) =>
		isTauri() ? invoke<string>('git_commit', { root, message, amend: !!options.amend, all: !!options.all }) : viaWeb((g) => g.commit(root, message, options)),
	branches: (root: string) => (isTauri() ? invoke<GitBranch[]>('git_branches', { root }) : viaWeb((g) => g.branches(root))),
	diff: (root: string, path: string, staged: boolean) => (isTauri() ? invoke<string>('git_diff', { root, path, staged }) : viaWeb((g) => g.diff(root, path, staged))),
	log: (root: string, limit = 50) => (isTauri() ? invoke<GitCommit[]>('git_log', { root, limit }) : viaWeb((g) => g.log(root, limit))),
	/** The commits that changed one file, newest first. */
	fileLog: (root: string, path: string, limit = 200) =>
		isTauri() ? invoke<GitFileCommit[]>('git_file_log', { root, path, limit }) : viaWeb((g) => g.fileLog(root, path, limit)),
	/** What a commit changed in one file. */
	commitDiff: (root: string, hash: string, path: string) =>
		isTauri() ? invoke<string>('git_commit_diff', { root, hash, path }) : viaWeb((g) => g.commitDiff(root, hash, path)),
	/** Desktop only: who last changed each line. */
	/** A text file as it was in a commit. */
	show: (root: string, hash: string, path: string) => (isTauri() ? invoke<string>('git_show', { root, hash, path }) : viaWeb((g) => g.show(root, hash, path))),
	blame: (root: string, path: string) => invoke<GitBlameLine[]>('git_blame', { root, path }),
	remote: (root: string, action: GitRemoteAction, branch?: string) =>
		isTauri() ? invoke<string>('git_remote', { root, action, branch }) : viaWeb((g) => g.remote(root, action, branch)),
	remotes: (root: string) => (isTauri() ? invoke<{ name: string; url: string }[]>('git_remotes', { root }) : viaWeb((g) => g.remotes(root))),
	/** Desktop only: into a new folder. */
	clone: (url: string, folder: string) => invoke<void>('git_clone', { url, folder }),
	/** Desktop only: the files without the history, in a temporary folder that the caller deletes. */
	download: (url: string, branch?: string) => invoke<string>('git_download', { url, branch }),
	/** Creates the remote repository (GitHub), adds it as origin and pushes. Returns the web URL. */
	publish: (root: string, options: PublishOptions) => invoke<string>('git_publish', { root, options }),
	/** Web version only: the name and email commits are made with (git asks for them on the command line). */
	identity: (root: string) => viaWeb((g) => g.identity(root)),
	setIdentity: (root: string, name: string, email: string) => viaWeb((g) => g.setIdentity(root, name, email))
};

// ---- accounts ---------------------------------------------------------------------

export type GitProvider = 'github' | 'gitlab' | 'other';

export interface GitAccount {
	provider: GitProvider;
	host: string;
	username: string;
	name?: string | null;
	avatarUrl?: string | null;
}

export interface PublishOptions {
	provider: GitProvider;
	host: string;
	username: string;
	name: string;
	private: boolean;
	description?: string;
	/** Remote URL, for other hosts. */
	url?: string;
	branch: string;
}

/** Sign-in through git's credential helper; tokens stay in the native side and the OS credential store. */
export const accounts = {
	available: () => isTauri(),
	helper: () => invoke<{ helpers: string[]; manager?: string | null }>('account_helper'),
	signIn: (provider: GitProvider, host: string) => invoke<GitAccount>('account_sign_in', { provider, host }),
	signInWithToken: (provider: GitProvider, host: string, username: string, token: string) =>
		invoke<GitAccount>('account_sign_in_token', { provider, host, username, token }),
	signOut: (host: string, username: string) => invoke<void>('account_sign_out', { host, username })
};

// ---- converter --------------------------------------------------------------------

export interface ConvertFormat {
	id: string;
	label: string;
	category: string;
	extensions: string[];
}

export interface ConvertStep {
	from: string;
	to: string;
	handler: string;
	handlerLabel: string;
}

export interface ConvertTool {
	id: string;
	label: string;
	program?: string | null;
	available: boolean;
	hint: string;
	/** Set when the app can install the tool (winget on Windows). */
	package?: string | null;
	/** The command that installs it by hand. */
	installCommand?: string | null;
}

export const converter = {
	available: () => isTauri(),
	catalog: (refresh = false) => invoke<{ formats: ConvertFormat[]; tools: ConvertTool[] }>('convert_catalog', { refresh }),
	targets: (path: string) => invoke<{ format: ConvertFormat; steps: ConvertStep[] }[]>('convert_targets', { path }),
	convert: (source: string, target: string, overwrite = false) =>
		invoke<{ output: string; steps: ConvertStep[] }>('convert_file', { source, target, overwrite }),
	/** Installs a tool (winget, in a console window) and returns the refreshed catalog. */
	install: (tool: string) => invoke<{ formats: ConvertFormat[]; tools: ConvertTool[] }>('convert_install', { tool })
};


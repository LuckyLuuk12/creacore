/**
 * File system of the web version (docs/decisions/0044). Files never leave
 * the device; there are two kinds of places:
 * - `/Browser Storage/...`: the site's private storage (the origin private file
 *   system). Every modern browser has it, phones included. Files arrive by
 *   drag and drop or upload and leave by download.
 * - `/@folder/<name>/...`: a real folder the person picked (File System
 *   Access API, Chrome and Edge on computers). Its handle is kept in
 *   IndexedDB; after a reload the browser asks again before CreaCore may use
 *   it, which needs a click (`requestAccess`).
 *
 * Errors are thrown as `{kind, message}`, like the native commands.
 */
import type { FsEntry, ListOptions } from './native-project';

export const BROWSER_ROOT = '/Browser Storage';
export const FOLDER_ROOT = '/@folder';
/** Where dropped and opened files without a target folder are written. */
export const DROPPED_FOLDER = `${BROWSER_ROOT}/Uploads`;

type Dir = FileSystemDirectoryHandle;
type Handle = FileSystemDirectoryHandle | FileSystemFileHandle;

interface PermissionHandle {
	queryPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
	requestPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

interface Located {
	/** The folder the path starts in. */
	root: Dir;
	/** Path of `root` (`/Browser Storage` or `/@folder/<name>`). */
	base: string;
	/** Names below `root`. */
	parts: string[];
	/** Name of a picked folder (permissions apply), undefined for browser storage. */
	folder?: string;
}

export function isWebPath(path: string): boolean {
	return [BROWSER_ROOT, FOLDER_ROOT].some((root) => path === root || path.startsWith(`${root}/`));
}

/** Whether the browser can open real folders (Chrome and Edge on computers). */
export function canPickFolders(): boolean {
	return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

function fail(kind: string, message: string): never {
	throw { kind, message };
}

function split(path: string): string[] {
	const parts = path.split('/').filter(Boolean);
	if (parts.some((p) => p === '.' || p === '..')) fail('invalidArgument', `${path} is not a valid path`);
	return parts;
}

const strip = (path: string) => path.replace(/\/+$/, '') || '/';
const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0)) || '/';
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

// ---- picked folders (IndexedDB) ------------------------------------------------------

let database: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
	database ??= new Promise((resolve, reject) => {
		const open = indexedDB.open('creacore-web-folders', 1);
		open.onupgradeneeded = () => open.result.createObjectStore('folders');
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	});
	return database;
}

async function request<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
	const store = (await db()).transaction('folders', mode).objectStore('folders');
	return new Promise((resolve, reject) => {
		const req = run(store);
		req.onsuccess = () => resolve(req.result as T);
		req.onerror = () => reject(req.error);
	});
}

let folders: Promise<Map<string, Dir>> | undefined;

function loadFolders(): Promise<Map<string, Dir>> {
	folders ??= (async () => {
		const [keys, values] = await Promise.all([
			request<IDBValidKey[]>('readonly', (s) => s.getAllKeys()),
			request<Dir[]>('readonly', (s) => s.getAll())
		]);
		return new Map(keys.map((k, i) => [String(k), values[i]!]));
	})();
	folders.catch(() => (folders = undefined));
	return folders;
}

/** Picked folders, oldest first. */
export async function webFolders(): Promise<{ name: string; path: string }[]> {
	return [...(await loadFolders()).keys()].map((name) => ({ name, path: `${FOLDER_ROOT}/${name}` }));
}

/** Remembers a picked folder and returns its path (the same path when it was picked before). */
export async function addFolder(handle: Dir): Promise<string> {
	const map = await loadFolders();
	for (const [name, known] of map) if (await known.isSameEntry(handle)) return `${FOLDER_ROOT}/${name}`;
	const base = handle.name.replace(/[\\/]/g, '_') || 'Folder';
	let name = base;
	for (let i = 2; map.has(name); i++) name = `${base} ${i}`;
	await request('readwrite', (s) => s.put(handle, name));
	map.set(name, handle);
	return `${FOLDER_ROOT}/${name}`;
}

/** Forgets a picked folder; its files stay where they are. */
export async function forgetFolder(path: string): Promise<void> {
	const [name] = split(strip(path).slice(FOLDER_ROOT.length));
	if (!name) return;
	await request('readwrite', (s) => s.delete(name));
	(await loadFolders()).delete(name);
	changed(FOLDER_ROOT);
}

/**
 * Asks for a real folder (Chrome and Edge), or returns browser storage where
 * the browser cannot open folders. Undefined when the person cancels.
 */
export async function pickWebFolder(): Promise<string | undefined> {
	if (!canPickFolders()) return BROWSER_ROOT;
	try {
		const picker = (window as unknown as { showDirectoryPicker(o: object): Promise<Dir> }).showDirectoryPicker;
		return await addFolder(await picker({ id: 'creacore', mode: 'readwrite' }));
	} catch (error) {
		if ((error as DOMException)?.name === 'AbortError') return undefined;
		throw error;
	}
}

// ---- access ----------------------------------------------------------------------

const accessListeners = new Set<(folder: string, path: string) => void>();

/** Called when a picked folder needs the person's OK again (after a reload). */
export function onAccessNeeded(listener: (folder: string, path: string) => void): () => void {
	accessListeners.add(listener);
	return () => accessListeners.delete(listener);
}

async function permission(handle: Dir, ask: boolean): Promise<boolean> {
	const h = handle as unknown as PermissionHandle;
	if (!h.queryPermission) return true;
	if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
	if (!ask || !h.requestPermission) return false;
	try {
		return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
	} catch {
		// No click to answer: the browser refuses to ask.
		return false;
	}
}

/** Asks the browser for access to the picked folder of `path`. Call it from a click. */
export async function requestAccess(path: string): Promise<boolean> {
	const loc = await locate(path);
	if (!loc.folder) return true;
	const granted = await permission(loc.root, true);
	if (granted) changed(loc.base);
	return granted;
}

async function ensureAccess(loc: Located): Promise<void> {
	if (!loc.folder || (await permission(loc.root, true))) return;
	for (const listener of accessListeners) listener(loc.folder, loc.base);
	fail('permission', `CreaCore needs your OK to use "${loc.folder}" again.`);
}

// ---- locating ----------------------------------------------------------------------

let storageRoot: Promise<Dir> | undefined;

function opfs(): Promise<Dir> {
	storageRoot ??= (async () => {
		if (!navigator.storage?.getDirectory) fail('unsupported', 'This browser cannot store files.');
		const root = await navigator.storage.getDirectory();
		return root.getDirectoryHandle('files', { create: true });
	})();
	storageRoot.catch(() => (storageRoot = undefined));
	return storageRoot;
}

let persisted = false;

/** Asks the browser not to clear stored files when space runs low (once). */
function keepStored(): void {
	if (persisted) return;
	persisted = true;
	void navigator.storage?.persist?.().catch(() => false);
}

async function locate(path: string): Promise<Located> {
	const clean = strip(path);
	if (clean === BROWSER_ROOT || clean.startsWith(`${BROWSER_ROOT}/`)) {
		return { root: await opfs(), base: BROWSER_ROOT, parts: split(clean.slice(BROWSER_ROOT.length)) };
	}
	const [name, ...parts] = split(clean.slice(FOLDER_ROOT.length));
	if (!name || !clean.startsWith(`${FOLDER_ROOT}/`)) fail('invalidArgument', `${path} is not a folder`);
	const root = (await loadFolders()).get(name);
	if (!root) fail('notFound', `"${name}" is no longer open here. Open the folder again.`);
	return { root, base: `${FOLDER_ROOT}/${name}`, parts, folder: name };
}

function domError(error: unknown, path: string): unknown {
	if (!(error instanceof DOMException)) return error;
	switch (error.name) {
		case 'NotFoundError':
			return { kind: 'notFound', message: `${path} does not exist` };
		case 'TypeMismatchError':
			return { kind: 'invalidArgument', message: `${path} is not the expected kind of item` };
		case 'NotAllowedError':
		case 'SecurityError':
			return { kind: 'permission', message: `No permission to use ${path}` };
		case 'QuotaExceededError':
			return { kind: 'io', message: 'The browser has no room left for files.' };
		case 'NoModificationAllowedError':
			return { kind: 'io', message: `${path} is in use` };
		case 'InvalidModificationError':
			return { kind: 'io', message: `${path} cannot be changed like this` };
		default:
			return { kind: 'io', message: error.message || String(error) };
	}
}

async function guard<T>(path: string, run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		throw domError(error, path);
	}
}

async function dirAt(root: Dir, parts: string[], create = false): Promise<Dir> {
	let dir = root;
	for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
	return dir;
}

async function childOf(dir: Dir, name: string): Promise<Handle> {
	try {
		return await dir.getFileHandle(name);
	} catch (error) {
		if ((error as DOMException)?.name !== 'TypeMismatchError') throw error;
		return dir.getDirectoryHandle(name);
	}
}

async function handleAt(loc: Located): Promise<Handle> {
	if (!loc.parts.length) return loc.root;
	return childOf(await dirAt(loc.root, loc.parts.slice(0, -1)), loc.parts.at(-1)!);
}

async function fileAt(loc: Located): Promise<FileSystemFileHandle> {
	const handle = await handleAt(loc);
	if (handle.kind !== 'file') fail('invalidArgument', `${loc.base}/${loc.parts.join('/')} is a folder`);
	return handle;
}

function children(dir: Dir): AsyncIterable<Handle> {
	return (dir as unknown as { values(): AsyncIterable<Handle> }).values();
}

async function entryOf(handle: Handle, path: string): Promise<FsEntry> {
	if (handle.kind === 'directory') return { name: handle.name, path, isDir: true, isSymlink: false, size: 0 };
	const file = await handle.getFile();
	return { name: handle.name, path, isDir: false, isSymlink: false, size: file.size, modified: file.lastModified };
}

function visible(name: string, options: ListOptions): boolean {
	if (!options.showHidden && name.startsWith('.')) return false;
	return !(options.exclude ?? []).some((pattern) => pattern === name || (pattern.startsWith('**/') && pattern.slice(3) === name));
}

// ---- reading -----------------------------------------------------------------------

export function list(path: string, options: ListOptions = {}): Promise<FsEntry[]> {
	return guard(path, async () => {
		if (strip(path) === FOLDER_ROOT) {
			return (await webFolders()).map(({ name, path }) => ({ name, path, isDir: true, isSymlink: false, size: 0 }));
		}
		const loc = await locate(path);
		await ensureAccess(loc);
		const dir = await dirAt(loc.root, loc.parts);
		const entries: FsEntry[] = [];
		for await (const handle of children(dir)) {
			if (!visible(handle.name, options)) continue;
			const entry = await entryOf(handle, `${strip(path)}/${handle.name}`);
			if (options.lookahead && handle.kind === 'directory') await annotate(entry, handle, options);
			entries.push(entry);
		}
		return entries;
	});
}

/** Marks empty folders and folders with a single entry (for compact folders). */
async function annotate(entry: FsEntry, dir: Dir, options: ListOptions, depth = 0): Promise<void> {
	const found: Handle[] = [];
	for await (const handle of children(dir)) {
		if (!visible(handle.name, options)) continue;
		found.push(handle);
		if (found.length > 1) return;
	}
	if (!found.length) entry.empty = true;
	else {
		const only = found[0]!;
		entry.onlyChild = await entryOf(only, `${entry.path}/${only.name}`);
		if (only.kind === 'directory' && depth < 32) await annotate(entry.onlyChild, only, options, depth + 1);
	}
}

/** Root-relative paths (with "/") of all files under `root`. */
export function listFiles(root: string, options: ListOptions = {}, limit = 50_000): Promise<{ files: string[]; truncated: boolean }> {
	return guard(root, async () => {
		const loc = await locate(root);
		await ensureAccess(loc);
		const files: string[] = [];
		let truncated = false;
		const walk = async (dir: Dir, prefix: string): Promise<void> => {
			for await (const handle of children(dir)) {
				if (truncated) return;
				if (!visible(handle.name, options)) continue;
				const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
				if (handle.kind === 'directory') await walk(handle, rel);
				else if (files.length >= limit) truncated = true;
				else files.push(rel);
			}
		};
		await walk(await dirAt(loc.root, loc.parts), '');
		return { files: files.sort(), truncated };
	});
}

/** Files with one of `extensions`, nearest folders first, handed over a few times a second. Resolves to true when there were more than `limit`. */
export function findFiles(
	root: string,
	extensions: string[],
	options: ListOptions,
	limit: number,
	found: (files: { path: string; size: number; modified?: number }[], folders: number) => boolean
): Promise<boolean> {
	return guard(root, async () => {
		const loc = await locate(root);
		await ensureAccess(loc);
		const queue: [Dir, string][] = [[await dirAt(loc.root, loc.parts), '']];
		let files: { path: string; size: number; modified?: number }[] = [];
		let total = 0;
		let folders = 0;
		let last = performance.now();
		for (let next = queue.shift(); next; next = queue.shift()) {
			const [dir, prefix] = next;
			folders++;
			try {
				for await (const handle of children(dir)) {
					if (!visible(handle.name, options)) continue;
					const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
					if (handle.kind === 'directory') queue.push([handle, rel]);
					else if (extensions.includes(handle.name.slice(handle.name.lastIndexOf('.') + 1).toLowerCase())) {
						if (total >= limit) {
							found(files, folders);
							return true;
						}
						const file = await handle.getFile().catch(() => undefined);
						files.push({ path: rel, size: file?.size ?? 0, modified: file?.lastModified });
						total++;
					}
					if (performance.now() - last < 200) continue;
					if (!found(files, folders)) return false;
					files = [];
					last = performance.now();
				}
			} catch (error) {
				// Only the folder itself has to be readable.
				if (folders === 1) throw error;
			}
		}
		found(files, folders);
		return false;
	});
}

export function stat(path: string): Promise<FsEntry | null> {
	return guard(path, async () => {
		const clean = strip(path);
		if (clean === FOLDER_ROOT) return { name: 'Folders', path: clean, isDir: true, isSymlink: false, size: 0 };
		const loc = await locate(clean).catch(() => undefined);
		if (!loc) return null;
		// A picked folder itself is known without asking for access again.
		if (!loc.parts.length) return { name: nameOf(clean), path: clean, isDir: true, isSymlink: false, size: 0 };
		await ensureAccess(loc);
		try {
			return await entryOf(await handleAt(loc), clean);
		} catch (error) {
			if ((error as DOMException)?.name === 'NotFoundError' || (error as DOMException)?.name === 'TypeMismatchError') return null;
			throw error;
		}
	});
}

/** Contents of a file, or its first `length` bytes. */
export function readBytes(path: string, length?: number): Promise<ArrayBuffer> {
	return guard(path, async () => {
		const loc = await locate(path);
		await ensureAccess(loc);
		const file = await (await fileAt(loc)).getFile();
		return (length === undefined ? file : file.slice(0, length)).arrayBuffer();
	});
}

/** A `File` for a path, to show it from a blob URL without copying it first. */
export function fileOf(path: string): Promise<File> {
	return guard(path, async () => {
		const loc = await locate(path);
		await ensureAccess(loc);
		return (await fileAt(loc)).getFile();
	});
}

// ---- writing -----------------------------------------------------------------------

/**
 * Writes through a worker where the browser has no writable streams for
 * stored files (Safari before 26): sync access handles only work there.
 */
const WRITER = `onmessage = async (e) => {
	const { parts, bytes } = e.data;
	try {
		let dir = await navigator.storage.getDirectory();
		for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
		const file = await dir.getFileHandle(parts[parts.length - 1], { create: true });
		const access = await file.createSyncAccessHandle();
		try {
			access.truncate(0);
			access.write(bytes, { at: 0 });
			access.flush();
		} finally {
			access.close();
		}
		postMessage({ ok: true });
	} catch (error) {
		postMessage({ ok: false, message: String((error && error.message) || error) });
	}
};`;

function writeInWorker(parts: string[], bytes: Uint8Array): Promise<void> {
	return new Promise((resolve, reject) => {
		const url = URL.createObjectURL(new Blob([WRITER], { type: 'text/javascript' }));
		const worker = new Worker(url);
		worker.onmessage = (event: MessageEvent<{ ok: boolean; message?: string }>) => {
			worker.terminate();
			URL.revokeObjectURL(url);
			if (event.data.ok) resolve();
			else reject({ kind: 'io', message: event.data.message ?? 'Writing failed' });
		};
		worker.onerror = (event) => {
			worker.terminate();
			URL.revokeObjectURL(url);
			reject({ kind: 'io', message: event.message || 'Writing failed' });
		};
		worker.postMessage({ parts, bytes });
	});
}

async function writeFile(loc: Located, bytes: Uint8Array): Promise<boolean> {
	const parts = loc.parts;
	if (!parts.length) fail('invalidArgument', `${loc.base} is a folder`);
	const dir = await dirAt(loc.root, parts.slice(0, -1), true);
	const name = parts.at(-1)!;
	const existed = await dir.getFileHandle(name).then(
		() => true,
		() => false
	);
	const handle = await dir.getFileHandle(name, { create: true });
	if ('createWritable' in handle) {
		const writable = await handle.createWritable();
		try {
			await writable.write(bytes as Uint8Array<ArrayBuffer>);
			await writable.close();
		} catch (error) {
			// The file keeps what it held (a full disk, for instance); a new one is not left behind empty.
			await writable.abort().catch(() => {});
			if (!existed) await dir.removeEntry(name).catch(() => {});
			throw error;
		}
	} else if (!loc.folder) {
		await writeInWorker(['files', ...parts], bytes);
	} else fail('unsupported', 'This browser cannot save into folders.');
	if (!loc.folder) keepStored();
	return !existed;
}

export function writeBytes(path: string, bytes: Uint8Array): Promise<void> {
	return guard(path, async () => {
		const loc = await locate(path);
		await ensureAccess(loc);
		if (await writeFile(loc, bytes)) changed(strip(path));
	});
}

/** A new file written in parts; it appears when closed. Without writable streams (older Safari) the parts wait in memory. */
export async function openStream(path: string): Promise<{ write(position: number, bytes: Uint8Array): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> {
	return guard(path, async () => {
		const loc = await locate(path);
		await ensureAccess(loc);
		const dir = await dirAt(loc.root, loc.parts.slice(0, -1), true);
		const name = loc.parts.at(-1)!;
		const handle = await dir.getFileHandle(name, { create: true });
		if ('createWritable' in handle) {
			const writable = await handle.createWritable();
			return {
				write: (position, bytes) => writable.write({ type: 'write', position, data: bytes as Uint8Array<ArrayBuffer> }),
				close: async () => {
					await writable.close();
					if (!loc.folder) keepStored();
					changed(strip(path));
				},
				abort: async () => {
					await writable.abort().catch(() => {});
					await dir.removeEntry(name).catch(() => {});
				}
			};
		}
		const parts: { position: number; bytes: Uint8Array }[] = [];
		return {
			write: async (position, bytes) => void parts.push({ position, bytes: bytes.slice() }),
			close: async () => {
				const all = new Uint8Array(parts.reduce((end, p) => Math.max(end, p.position + p.bytes.length), 0));
				for (const p of parts) all.set(p.bytes, p.position);
				await writeBytes(path, all);
			},
			abort: async () => void (await dir.removeEntry(name).catch(() => {}))
		};
	});
}

export function create(path: string, dir: boolean): Promise<void> {
	return guard(path, async () => {
		const loc = await locate(path);
		await ensureAccess(loc);
		if (await stat(path)) fail('invalidArgument', `${path} already exists`);
		if (dir) await dirAt(loc.root, loc.parts, true);
		else await writeFile(loc, new Uint8Array());
		changed(strip(path));
	});
}

/** "name copy", "name copy 2"... for a taken `path`. */
async function freeCopy(path: string): Promise<string> {
	let target = path;
	for (let i = 1; await stat(target); i++) {
		const dot = path.lastIndexOf('.');
		const hasExt = dot > path.lastIndexOf('/') + 1;
		const stem = hasExt ? path.slice(0, dot) : path;
		const ext = hasExt ? path.slice(dot) : '';
		target = `${stem}${i === 1 ? ' copy' : ` copy ${i}`}${ext}`;
	}
	return target;
}

async function copyTree(from: Handle, to: Located): Promise<void> {
	if (from.kind === 'file') {
		await writeFile(to, new Uint8Array(await (await from.getFile()).arrayBuffer()));
		return;
	}
	await dirAt(to.root, to.parts, true);
	for await (const child of children(from)) await copyTree(child, { ...to, parts: [...to.parts, child.name] });
}

/** A folder put into itself would copy without end, or be deleted with what it moved to. */
function notInto(from: string, to: string): void {
	if (`${strip(to)}/`.startsWith(`${strip(from)}/`) && strip(to) !== strip(from)) fail('invalidArgument', 'A folder cannot be put into itself.');
}

/** Copies to `to`, or to a free "copy" variant of it. Returns the path used. */
export function copy(from: string, to: string): Promise<string> {
	return guard(from, async () => {
		const source = await locate(from);
		await ensureAccess(source);
		const target = await freeCopy(strip(to));
		notInto(from, target);
		const dest = await locate(target);
		await ensureAccess(dest);
		await copyTree(await handleAt(source), dest);
		changed(target);
		return target;
	});
}

export function rename(from: string, to: string): Promise<void> {
	return guard(from, async () => {
		const source = await locate(from);
		const dest = await locate(to);
		await ensureAccess(source);
		await ensureAccess(dest);
		if (!source.parts.length) fail('invalidArgument', 'A picked folder cannot be renamed here.');
		if (strip(from) === strip(to)) return;
		notInto(from, to);
		const caseOnly = strip(from).toLowerCase() === strip(to).toLowerCase();
		if (!caseOnly && (await stat(to))) fail('invalidArgument', `${to} already exists`);
		const handle = await handleAt(source);
		const destDir = await dirAt(dest.root, dest.parts.slice(0, -1), true);
		const name = dest.parts.at(-1)!;
		const move = (handle as unknown as { move?(dir: Dir, name: string): Promise<void> }).move;
		let moved = false;
		if (move && handle.kind === 'file' && source.root === dest.root) {
			moved = await move.call(handle, destDir, name).then(
				() => true,
				() => false
			);
		}
		if (!moved) {
			if (caseOnly) {
				// Same name in other letters: go through a temporary name.
				const temp = { ...dest, parts: [...dest.parts.slice(0, -1), `.creacore-${Date.now()}.tmp`] };
				await copyTree(handle, temp);
				await removeAt(source);
				await copyTree(await handleAt(temp), dest);
				await removeAt(temp);
			} else {
				await copyTree(handle, dest);
				await removeAt(source);
			}
		}
		changed(strip(from), strip(to));
	});
}

async function removeAt(loc: Located): Promise<void> {
	const parent = await dirAt(loc.root, loc.parts.slice(0, -1));
	await parent.removeEntry(loc.parts.at(-1)!, { recursive: true });
}

/** Deletes for good: browsers have no trash. Removing a picked folder only forgets it. */
export function remove(paths: string[]): Promise<void> {
	return guard(paths[0] ?? '', async () => {
		for (const path of paths) {
			const loc = await locate(path);
			if (!loc.parts.length) {
				if (loc.folder) await forgetFolder(path);
				else fail('invalidArgument', 'Browser storage itself cannot be deleted.');
				continue;
			}
			await ensureAccess(loc);
			await removeAt(loc);
		}
		changed(...paths.map(strip));
	});
}

/** Writes `bytes` as `name` into `folder` (dropped files) without overwriting. Returns the path. */
export function importBytes(bytes: Uint8Array, name: string, folder = DROPPED_FOLDER): Promise<string> {
	return guard(folder, async () => {
		const target = await freeCopy(`${strip(folder)}/${name.replace(/[\\/]/g, '_')}`);
		await writeBytes(target, bytes);
		return target;
	});
}

// ---- changes -----------------------------------------------------------------------

const watchers = new Set<{ root: string; listener: (folders: string[]) => void }>();

function changed(...paths: string[]): void {
	const folders = [...new Set(paths.flatMap((p) => [p, parentOf(p)]))];
	queueMicrotask(() => {
		for (const w of watchers) {
			const hit = folders.filter((f) => f === w.root || f.startsWith(`${w.root}/`));
			if (hit.length) w.listener(hit);
		}
	});
}

/**
 * Reports changes the app itself makes. Changes by other programs in a
 * picked folder are not reported: browsers cannot watch folders yet.
 */
export function watch(root: string, listener: (folders: string[]) => void): () => void {
	const watcher = { root: strip(root), listener };
	watchers.add(watcher);
	return () => watchers.delete(watcher);
}

/** Space used and available for browser storage, when the browser tells. */
export async function storageEstimate(): Promise<{ used: number; quota: number } | undefined> {
	const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
	return estimate?.quota ? { used: estimate.usage ?? 0, quota: estimate.quota } : undefined;
}

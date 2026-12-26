/**
 * Files from outside the app: dropped from the file manager, or copied there
 * and pasted (docs/decisions/0028).
 *
 * Native window drag and drop is off so HTML5 drag and drop keeps working
 * for tabs, panels and the explorer. A drop therefore arrives as a DOM
 * event, which only carries `File` objects. Their real paths come from:
 * - Windows: the native drop bridge (WebView2 reveals the paths of files
 *   the page posts to the host);
 * - `text/uri-list`, where the webview offers it (Linux);
 * - otherwise only the contents are known: copying into a folder writes
 *   them there, opening writes them to a folder in the app's cache first.
 */
import { isTauri } from '#lib/core/platform/platform.ts';
import { basename, join, samePath } from '#lib/core/paths/paths.ts';
import type { Application } from './application.svelte';
import { importBytes, nativeErrorMessage, statPath } from './native-project';
import { addFolder } from './web-fs';

/** A dropped or pasted item: its path, or only its contents when the path is hidden. */
export type ExternalItem = { path: string } | { file: File };

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('#lib/core/platform/backend.ts');
	return invoke<T>(command, args);
}

/** The drag carries files from outside the page (not a tab, panel or explorer row). */
export function draggingFiles(transfer: DataTransfer | null | undefined): boolean {
	return !!transfer && [...transfer.types].includes('Files');
}

/** Local paths of a `text/uri-list` (file:// lines only). */
export function pathsFromUriList(list: string): string[] {
	const paths: string[] = [];
	for (const line of list.split(/\r?\n/)) {
		const uri = line.trim();
		if (!uri || uri.startsWith('#') || !uri.toLowerCase().startsWith('file:')) continue;
		try {
			const url = new URL(uri);
			let path = decodeURIComponent(url.pathname);
			if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1).replace(/\//g, '\\');
			else if (url.host) path = `\\\\${url.host}${path.replace(/\//g, '\\')}`;
			paths.push(path);
		} catch {
			// Not a URL: skip the line.
		}
	}
	return paths;
}

// ---- drop bridge -------------------------------------------------------------------

const DROP_EVENT = 'creacore://dropped-paths';
const pending = new Map<string, (paths: string[]) => void>();
let bridge: Promise<boolean> | undefined;

/** Hooks this window's webview so drops can ask for real paths. Call once at startup. */
export function enableDropBridge(): Promise<boolean> {
	if (!isTauri()) return Promise.resolve(false);
	bridge ??= (async () => {
		const { listen } = await import('@tauri-apps/api/event');
		await listen<{ id: string; paths: string[] }>(DROP_EVENT, (event) => {
			pending.get(event.payload.id)?.(event.payload.paths);
		});
		return invoke<boolean>('drop_bridge_enable');
	})().catch(() => false);
	return bridge;
}

interface WebView2 {
	postMessageWithAdditionalObjects(message: unknown, objects: ArrayLike<File>): void;
}

function webview2(): WebView2 | undefined {
	const webview = (globalThis as { chrome?: { webview?: Partial<WebView2> } }).chrome?.webview;
	return typeof webview?.postMessageWithAdditionalObjects === 'function' ? (webview as WebView2) : undefined;
}

let nextDrop = 1;

async function pathsThroughBridge(files: File[]): Promise<string[]> {
	const host = webview2();
	if (!host || !(await enableDropBridge())) return [];
	const id = `drop-${Date.now()}-${nextDrop++}`;
	return new Promise<string[]>((resolve) => {
		const done = (paths: string[]) => {
			pending.delete(id);
			clearTimeout(timer);
			resolve(paths);
		};
		const timer = setTimeout(() => done([]), 3000);
		pending.set(id, done);
		try {
			host.postMessageWithAdditionalObjects({ creacoreDrop: id }, files);
		} catch {
			done([]);
		}
	});
}

/**
 * What a drop carries. Reads the event synchronously (call it from the drop
 * handler); the paths may take a moment to arrive.
 */
export function droppedItems(event: DragEvent): Promise<ExternalItem[]> {
	const transfer = event.dataTransfer;
	if (!transfer) return Promise.resolve([]);
	const uris = pathsFromUriList(transfer.getData('text/uri-list'));
	if (uris.length) return Promise.resolve(uris.map((path) => ({ path })));
	// Folders have no readable contents; without a path they are left out.
	const entries = [...transfer.items].filter((item) => item.kind === 'file');
	const folders = new Set(entries.flatMap((item, i) => (item.webkitGetAsEntry?.()?.isDirectory ? [i] : [])));
	const files = [...transfer.files];
	if (!isTauri()) {
		// Web version: a dropped folder becomes a picked folder where the browser
		// hands out its handle (Chrome and Edge). The handle must be asked for now.
		const handles = entries.map((item, i) =>
			folders.has(i) && 'getAsFileSystemHandle' in item
				? (item as DataTransferItem & { getAsFileSystemHandle(): Promise<FileSystemHandle | null> }).getAsFileSystemHandle().catch(() => null)
				: null
		);
		return (async () => {
			const picked: ExternalItem[] = [];
			for (const handle of await Promise.all(handles)) {
				if (handle?.kind === 'directory') picked.push({ path: await addFolder(handle as FileSystemDirectoryHandle) });
			}
			return [...picked, ...files.filter((_, i) => !folders.has(i)).map((file) => ({ file }))];
		})();
	}
	return pathsThroughBridge(files).then((paths) =>
		paths.length === files.length ? paths.map((path) => ({ path })) : files.filter((_, i) => !folders.has(i)).map((file) => ({ file }))
	);
}

/** MIME types of the files a drag carries (names are hidden until the drop). */
export function draggedKinds(transfer: DataTransfer | null | undefined): string[] {
	return [...(transfer?.items ?? [])].filter((item) => item.kind === 'file').map((item) => item.type);
}

// ---- clipboard ----------------------------------------------------------------------

/** Paths of files on the system clipboard (copied in the file manager or the explorer). */
export async function clipboardFilePaths(): Promise<string[]> {
	if (!isTauri()) return [];
	return invoke<string[]>('clipboard_file_paths').catch(() => []);
}

/** Puts files on the system clipboard, so the file manager can paste them. */
export async function setClipboardFilePaths(paths: string[]): Promise<void> {
	if (!isTauri() || !paths.length) return;
	await invoke('clipboard_set_file_paths', { paths });
}

// ---- receiving ----------------------------------------------------------------------

export const itemName = (item: ExternalItem) => ('path' in item ? basename(item.path) : item.file.name);

/**
 * Copies items into `folder` (never overwriting: a taken name gets a "copy"
 * variant). Returns the paths written.
 */
export async function copyInto(app: Application, items: ExternalItem[], folder: string): Promise<string[]> {
	const written: string[] = [];
	for (const item of items) {
		try {
			if ('path' in item) written.push(await app.files.copy(item.path, join(folder, basename(item.path))));
			else written.push(await importBytes(new Uint8Array(await item.file.arrayBuffer()), item.file.name, folder));
		} catch (error) {
			app.notifications.error(`Could not copy ${itemName(item)}`, nativeErrorMessage(error));
		}
	}
	app.project.notifyChanged([folder]);
	return written;
}

/** Paths to open: items with a path as they are, others written to the app's cache first. */
export async function localPaths(app: Application, items: ExternalItem[]): Promise<string[]> {
	const paths: string[] = [];
	for (const item of items) {
		if ('path' in item) paths.push(item.path);
		else {
			try {
				paths.push(await importBytes(new Uint8Array(await item.file.arrayBuffer()), item.file.name));
			} catch (error) {
				app.notifications.error(`Could not open ${item.file.name}`, nativeErrorMessage(error));
			}
		}
	}
	return paths;
}

/** Splits paths into folders and files. */
export async function splitFolders(paths: string[]): Promise<{ folders: string[]; files: string[] }> {
	const stats = await Promise.all(paths.map((p) => statPath(p).catch(() => null)));
	const folders = paths.filter((_, i) => stats[i]?.isDir);
	return { folders, files: paths.filter((_, i) => !stats[i]?.isDir) };
}

export type ReceivePlan =
	| { kind: 'compare'; left: string; right: string; skippedFolders: boolean }
	| { kind: 'openFolder'; folder: string; skippedFolders: false }
	| { kind: 'open'; files: string[]; skippedFolders: boolean };

/**
 * What to do with dropped or pasted files:
 * - a single folder alone opens as the project;
 * - one image onto an open image (`compareWith`) compares the two;
 * - otherwise the files open; folders among other files are skipped.
 */
export function planReceive(input: { files: string[]; folders: string[]; compareWith?: string; isImage: (path: string) => boolean }): ReceivePlan {
	const { files, folders, compareWith, isImage } = input;
	if (!files.length && folders.length === 1) return { kind: 'openFolder', folder: folders[0]!, skippedFolders: false };
	const skippedFolders = folders.length > 0;
	const [only] = files;
	if (compareWith && files.length === 1 && only && isImage(only) && !samePath(compareWith, only)) return { kind: 'compare', left: compareWith, right: only, skippedFolders };
	return { kind: 'open', files, skippedFolders };
}

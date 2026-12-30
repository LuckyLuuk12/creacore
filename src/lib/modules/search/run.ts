/** Runs a search: natively in the app, in a worker in a browser. */
import { listFiles, readHead, readText, statPath } from '#lib/app/native-project.ts';
import { join } from '#lib/core/paths/paths.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { pathMatcher, type SearchQuery, type TextMatch } from './query';

export const MAX_MATCHES = 10_000;
const MAX_FILE = 5 * 1024 * 1024;
const FILE_TIMEOUT = 2000;

export interface SearchScope {
	root: string;
	include: string[];
	exclude: string[];
	useIgnoreFiles: boolean;
	/** Also files that are only online (OneDrive and others), which downloads them. */
	onlineFiles?: boolean;
	/** Files with unsaved changes; the caller searches those itself. */
	skip: string[];
}

export interface FileMatches {
	path: string;
	matches: TextMatch[];
}

export interface SearchSummary {
	matches: number;
	tooLarge: number;
	/** Files left out because they are only online (only in the app). */
	online: number;
	limited: boolean;
	/** Files whose search took too long (only in a browser). */
	timedOut: string[];
}

let nextId = 1;

export async function runSearch(query: SearchQuery, scope: SearchScope, signal: AbortSignal, found: (file: FileMatches) => void): Promise<SearchSummary> {
	if (isTauri()) return runNative(query, scope, signal, found);
	return runInWorker(query, scope, signal, found);
}

async function runNative(query: SearchQuery, scope: SearchScope, signal: AbortSignal, found: (file: FileMatches) => void): Promise<SearchSummary> {
	const { invoke, Channel } = await import('#lib/core/platform/backend.ts');
	// Windows are separate webviews with their own counters.
	const id = `${Date.now()}-${nextId++}-${Math.random()}`;
	const channel = new Channel<FileMatches>();
	channel.onmessage = (file) => {
		if (!signal.aborted) found(file);
	};
	const cancel = () => void invoke('search_cancel', { id }).catch(() => undefined);
	signal.addEventListener('abort', cancel, { once: true });
	try {
		const { root, ...rest } = scope;
		const summary = await invoke<Omit<SearchSummary, 'timedOut'>>('search_start', { id, root, query: { ...query, ...rest, limit: MAX_MATCHES }, found: channel });
		return { ...summary, timedOut: [] };
	} finally {
		signal.removeEventListener('abort', cancel);
	}
}

async function runInWorker(query: SearchQuery, scope: SearchScope, signal: AbortSignal, found: (file: FileMatches) => void): Promise<SearchSummary> {
	const summary: SearchSummary = { matches: 0, tooLarge: 0, online: 0, limited: false, timedOut: [] };
	const { files } = await listFiles(scope.root, { showHidden: true, exclude: scope.exclude, root: scope.root });
	const included = scope.include.length ? pathMatcher(scope.include) : () => true;
	const skip = new Set(scope.skip);
	let worker: Worker | undefined;
	try {
		for (const file of files) {
			if (signal.aborted) break;
			const path = join(scope.root, file);
			if (!included(file) || skip.has(path)) continue;
			try {
				if (((await statPath(path))?.size ?? 0) > MAX_FILE) {
					summary.tooLarge++;
					continue;
				}
				if ((await readHead(path, 8192)).includes(0)) continue;
				const text = await readText(path);
				worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
				const matches = await ask(worker, { text, query, limit: MAX_MATCHES - summary.matches });
				if (signal.aborted) break;
				if (!matches) {
					summary.timedOut.push(path);
					worker.terminate();
					worker = undefined;
				} else if (matches.length) {
					summary.matches += matches.length;
					found({ path, matches });
					if (summary.matches >= MAX_MATCHES) {
						summary.limited = true;
						break;
					}
				}
			} catch {
				// Unreadable: the file was removed meanwhile, or access was withdrawn.
			}
		}
	} finally {
		worker?.terminate();
	}
	return summary;
}

function ask(worker: Worker, message: { text: string; query: SearchQuery; limit: number }): Promise<TextMatch[] | undefined> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => resolve(undefined), FILE_TIMEOUT);
		worker.onmessage = (event: MessageEvent<TextMatch[]>) => {
			clearTimeout(timer);
			resolve(event.data);
		};
		worker.onerror = (event) => {
			clearTimeout(timer);
			reject(new Error(event.message));
		};
		worker.postMessage(message);
	});
}

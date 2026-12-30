import type { Application } from '#lib/app/application.svelte.ts';
import { nativeErrorMessage, readText, writeText } from '#lib/app/native-project.ts';
import { isRemotePath } from '#lib/app/remote-fs.ts';
import { basename, dirname, isUnder, samePath } from '#lib/core/paths/paths.ts';
import { applyCodeEdits } from '#lib/modules/text-files/code/commands.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { filePatterns, pathMatcher, replaceMatches, replacementFor, searchText, toRegExp, type SearchQuery, type TextMatch } from './query';
import { MAX_MATCHES, runSearch, type FileMatches, type SearchSummary } from './run';

/** Context keys of the search commands. */
export const HAS_RESULTS = 'searchHasResults';
export const CAN_UNDO = 'searchCanUndo';

export type ResultRow = { kind: 'file'; file: FileMatches } | { kind: 'match'; file: FileMatches; match: TextMatch };

/** A file written by a replace, to put it back. */
interface Written {
	path: string;
	before: string;
	after: string;
}

const textOf = (document: EditorDocument): string | undefined => {
	const text = (document.model as { text?: unknown } | undefined)?.text;
	return typeof text === 'string' ? text : undefined;
};

/** Query, results and replacing of the Search panel. */
export class SearchModel {
	pattern = $state('');
	replacement = $state('');
	regex = $state(false);
	matchCase = $state(false);
	wholeWord = $state(false);
	include = $state('');
	exclude = $state('');
	useIgnoreFiles = $state(true);
	/** Also searches files that are only online, which downloads them. */
	onlineFiles = $state(false);
	replacing = $state(false);
	showFilters = $state(false);

	results = $state.raw<FileMatches[]>([]);
	summary = $state.raw<SearchSummary | undefined>(undefined);
	searching = $state(false);
	error = $state<string | undefined>(undefined);
	collapsed = $state.raw<ReadonlySet<string>>(new Set());
	current = $state.raw<TextMatch | undefined>(undefined);
	/** Asks the panel to focus and select the query. */
	focusRequest = $state(0);
	undoable = $state.raw<Written[]>([]);

	/** The query the results belong to. */
	#ran: SearchQuery | undefined;
	#abort: AbortController | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;

	#stopEffects: () => void;

	constructor(private readonly app: Application) {
		this.#stopEffects = $effect.root(() => {
			$effect(() => app.context.set(HAS_RESULTS, this.results.length > 0));
			$effect(() => app.context.set(CAN_UNDO, this.undoable.length > 0));
		});
	}

	readonly rows = $derived.by(() => {
		const rows: ResultRow[] = [];
		for (const file of this.results) {
			rows.push({ kind: 'file', file });
			if (!this.collapsed.has(file.path)) for (const match of file.matches) rows.push({ kind: 'match', file, match });
		}
		return rows;
	});

	readonly count = $derived(this.results.reduce((n, f) => n + f.matches.length, 0));

	get query(): SearchQuery {
		return { pattern: this.pattern, regex: this.regex, matchCase: this.matchCase, wholeWord: this.wholeWord };
	}

	/** Searches shortly after the last change of the query. */
	schedule(): void {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.run(), 300);
	}

	async run(): Promise<void> {
		clearTimeout(this.#timer);
		this.#abort?.abort();
		const root = this.app.project.root;
		const query = this.query;
		this.results = [];
		this.summary = undefined;
		this.error = undefined;
		this.current = undefined;
		this.collapsed = new Set();
		this.searching = false;
		if (!root || !query.pattern) return;
		if (isRemotePath(root)) {
			this.error = 'Folders on another device cannot be searched from here.';
			return;
		}
		const abort = new AbortController();
		this.#abort = abort;
		this.#ran = query;
		this.searching = true;
		const include = filePatterns(this.include);
		const exclude = ['.git', ...(this.app.settings.get('explorer.exclude') ?? []), ...(this.app.settings.get('search.exclude') ?? []), ...filePatterns(this.exclude)];
		const found: FileMatches[] = [];
		let shown = 0;
		const show = () => {
			shown = performance.now();
			this.results = [...found].sort((a, b) => a.path.localeCompare(b.path));
		};
		const add = (file: FileMatches) => {
			if (abort.signal.aborted) return;
			found.push(file);
			if (performance.now() - shown > 120) show();
		};
		try {
			if (query.regex && !this.#nativeOnly(query)) toRegExp(query);
			// Unsaved text is searched as it is in the editor.
			const open = this.app.documents.all().filter((d) => d.dirty && d.resource && isUnder(d.resource, root) && textOf(d) !== undefined);
			const included = include.length ? pathMatcher(include) : () => true;
			const excluded = pathMatcher(exclude);
			for (const document of open) {
				const relative = this.app.project.relative(document.resource!).replace(/\\/g, '/');
				if (!included(relative) || relative.split('/').some((_, i, parts) => excluded(parts.slice(0, i + 1).join('/')))) continue;
				const matches = searchText(textOf(document)!, query, MAX_MATCHES);
				if (matches.length) add({ path: document.resource!, matches });
			}
			const summary = await runSearch(query, { root, include, exclude, useIgnoreFiles: this.useIgnoreFiles, onlineFiles: this.onlineFiles, skip: open.map((d) => d.resource!) }, abort.signal, add);
			if (abort.signal.aborted) return;
			show();
			this.summary = summary;
		} catch (error) {
			if (!abort.signal.aborted) this.error = error instanceof SyntaxError ? error.message.replace(/^Invalid regular expression: /, 'Invalid regular expression ') : nativeErrorMessage(error);
		} finally {
			if (this.#abort === abort) this.searching = false;
		}
	}

	/** Inline flags such as (?i) exist in the native search but not in JavaScript; let it decide. */
	#nativeOnly(query: SearchQuery): boolean {
		return /^\(\?[a-zA-Z-]+\)/.test(query.pattern) && !this.app.documents.dirtyDocuments().length;
	}

	stop(): void {
		this.#abort?.abort();
		this.searching = false;
	}

	clear(): void {
		this.pattern = '';
		void this.run();
	}

	toggle(path: string): void {
		const next = new Set(this.collapsed);
		if (!next.delete(path)) next.add(path);
		this.collapsed = next;
	}

	collapseAll(): void {
		this.collapsed = this.collapsed.size ? new Set() : new Set(this.results.map((f) => f.path));
	}

	/** Takes a match, or a whole file, out of the results (and so out of a replace). */
	dismiss(file: FileMatches, match?: TextMatch): void {
		this.results = this.results.flatMap((f) => {
			if (f !== file) return [f];
			const matches = match ? f.matches.filter((m) => m !== match) : [];
			return matches.length ? [{ ...f, matches }] : [];
		});
	}

	/** Shown next to the match while replacing. */
	previewReplacement(match: TextMatch): string {
		if (!this.#ran) return '';
		// A cut line may lack context for the expression; the replace itself uses the whole line.
		const local = { ...match, start: match.start - match.offset, end: match.end - match.offset };
		return replacementFor(match.preview, local, this.#ran, this.replacement);
	}

	async open(file: FileMatches, match: TextMatch): Promise<void> {
		this.current = match;
		const { openLocation } = await import('#lib/modules/text-files/code/commands.ts');
		await openLocation(this.app, { path: file.path, range: [match.line, match.start, match.line, match.end] });
	}

	/** Opens the next or previous match. */
	async step(delta: 1 | -1): Promise<void> {
		const all = this.results.flatMap((file) => file.matches.map((match) => ({ file, match })));
		if (!all.length) return;
		const at = all.findIndex((m) => m.match === this.current);
		const next = all[at < 0 ? (delta > 0 ? 0 : all.length - 1) : (at + delta + all.length) % all.length]!;
		await this.open(next.file, next.match);
	}

	/**
	 * Replaces the given matches. Open files change in their editor and stay
	 * unsaved; others are written. A file that changed since the search is
	 * left alone.
	 */
	async replace(targets: FileMatches[]): Promise<void> {
		const query = this.#ran;
		if (!query || !targets.length) return;
		const skipped: string[] = [];
		const written: Written[] = [];
		let count = 0;
		for (const file of targets) {
			try {
				const open = this.app.documents.all().find((d) => d.resource && samePath(d.resource, file.path) && textOf(d) !== undefined);
				const before = open ? textOf(open)! : await readText(file.path);
				const after = replaceMatches(before, file.matches, query, this.replacement);
				if (after === undefined) {
					skipped.push(file.path);
					continue;
				}
				if (open) {
					const lines = before.split(/\r?\n/);
					await applyCodeEdits(
						this.app,
						file.matches.map((m) => ({ path: file.path, range: [m.line, m.start, m.line, m.end], newText: replacementFor(lines[m.line]!, m, query, this.replacement) }))
					);
				} else {
					await this.app.files.beforeWrite(file.path, 'replace');
					await writeText(file.path, after);
					written.push({ path: file.path, before, after });
				}
				count += file.matches.length;
				const done = new Set(file.matches);
				this.results = this.results.flatMap((f) => {
					if (f.path !== file.path) return [f];
					const matches = f.matches.filter((m) => !done.has(m));
					return matches.length ? [{ ...f, matches }] : [];
				});
			} catch (error) {
				this.app.log.warn(`Replace in ${file.path} failed: ${nativeErrorMessage(error)}`);
				skipped.push(file.path);
			}
		}
		if (written.length) {
			this.undoable = written;
			this.app.project.notifyChanged([...new Set(written.map((w) => dirname(w.path)))]);
		}
		if (count) this.app.notifications.success(`Replaced ${count} ${count === 1 ? 'match' : 'matches'}`, written.length < targets.length - skipped.length ? 'Files open in an editor are changed there and not saved yet.' : undefined);
		if (skipped.length) this.app.notifications.warn(`${skipped.length} ${skipped.length === 1 ? 'file was' : 'files were'} skipped`, `Changed since the search, or not writable: ${skipped.slice(0, 5).map((p) => basename(p)).join(', ')}${skipped.length > 5 ? '…' : ''}`);
		// What is left has moved when a line was replaced only in part.
		if (this.results.some((f) => targets.some((t) => t.path === f.path))) await this.run();
	}

	/** Puts back the files the last replace wrote, unless they changed again. */
	async undoReplace(): Promise<void> {
		const files = this.undoable;
		this.undoable = [];
		const kept: string[] = [];
		for (const file of files) {
			try {
				const open = this.app.documents.all().find((d) => d.resource && samePath(d.resource, file.path) && textOf(d) !== undefined);
				if (open?.dirty || (await readText(file.path)) !== file.after) kept.push(file.path);
				else {
					await writeText(file.path, file.before);
					// Opened after the replace: show what is on disk again.
					if (open) (open.model as { text: string }).text = file.before;
				}
			} catch {
				kept.push(file.path);
			}
		}
		this.app.project.notifyChanged([...new Set(files.map((w) => dirname(w.path)))]);
		if (kept.length) this.app.notifications.warn(`${kept.length} ${kept.length === 1 ? 'file' : 'files'} not put back`, `Changed after the replace: ${kept.slice(0, 5).map((p) => basename(p)).join(', ')}`);
		else this.app.notifications.success('Replace undone');
		await this.run();
	}

	dispose(): void {
		this.#stopEffects();
		clearTimeout(this.#timer);
		this.#abort?.abort();
	}
}

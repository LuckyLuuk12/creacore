/**
 * The extension host's core, shared by the web worker and the Node.js
 * process: documents and editors mirrored from the app, the `vscode` module
 * each extension gets, and the language features the app asks for.
 *
 * What CreaCore implements is forwarded to the app. Anything else is a
 * harmless stand-in that records its name, so an extension that uses an
 * API we lack keeps running ("soft fail").
 */
import { matchGlob } from '../glob';
import type {
	CompletionData,
	DecorationStyle,
	DiagnosticData,
	DocumentData,
	EditData,
	EditorData,
	FromHost,
	HoverData,
	HostState,
	LoadMessage,
	LocationData,
	ProvideRequest,
	RangeData,
	SignatureData,
	SymbolData,
	TextChange,
	ToHost
} from './protocol';
import {
	CancellationTokenSource,
	classes,
	CompletionList,
	Disposable,
	DocumentSymbol,
	Emitter,
	enums,
	Location,
	MarkdownString,
	Position,
	Range,
	RelativePattern,
	Selection,
	SnippetString,
	SymbolInformation,
	TabInputText,
	TextEdit,
	Uri,
	WorkspaceEdit
} from './types';

export interface ExtensionModule {
	activate?: (context: unknown) => unknown;
	deactivate?: () => unknown;
}

export interface ConsoleLike {
	log(...a: unknown[]): void;
	info(...a: unknown[]): void;
	debug(...a: unknown[]): void;
	warn(...a: unknown[]): void;
	error(...a: unknown[]): void;
	trace(...a: unknown[]): void;
}

export interface FileStatData {
	type: number;
	size: number;
	mtime: number;
	ctime: number;
}

/** Direct file access, where the host has it (Node.js); otherwise files go through the app. */
export interface HostFileSystem {
	readFile(path: string): Promise<Uint8Array>;
	writeFile(path: string, data: Uint8Array): Promise<void>;
	stat(path: string): Promise<FileStatData>;
	readDirectory(path: string): Promise<[string, number][]>;
	createDirectory(path: string): Promise<void>;
	delete(path: string, recursive: boolean): Promise<void>;
	rename(from: string, to: string, overwrite: boolean): Promise<void>;
}

export interface HostEnvironment {
	kind: 'web' | 'node';
	post(message: FromHost): void;
	/** Runs an extension's entry file and returns its exports. */
	load(message: LoadMessage, api: object, console: ConsoleLike): ExtensionModule;
	fs?: HostFileSystem;
	/** Joins a folder and a file name the way the host's platform does. */
	join(...parts: string[]): string;
}

/** Settings VS Code itself declares that extensions commonly read. */
const BUILTIN_DEFAULTS: Record<string, unknown> = {
	'editor.tabSize': 4,
	'editor.insertSpaces': true,
	'editor.formatOnSave': false,
	'editor.wordSeparators': '`~!@#$%^&*()-=+[{]}\\|;:\'",.<>/?',
	'files.encoding': 'utf8',
	'files.eol': 'auto',
	'files.exclude': { '**/.git': true, '**/.svn': true, '**/.hg': true, '**/CVS': true, '**/.DS_Store': true, '**/Thumbs.db': true },
	'files.watcherExclude': { '**/.git/objects/**': true, '**/node_modules/*/**': true },
	'search.exclude': { '**/node_modules': true, '**/bower_components': true },
	'http.proxy': '',
	'http.proxyStrictSSL': true,
	'telemetry.telemetryLevel': 'off'
};

const DEFAULT_WORD = /(-?\d*\.\d\w*)|([^`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]+)/g;

const keyOf = (path: string) => {
	const p = path.replace(/\\/g, '/');
	return /^[a-z]:/i.test(p) ? p.toLowerCase() : p;
};

const errorText = (error: unknown) => (error instanceof Error ? (error.stack ?? error.message) : String(error));

export function createHost(env: HostEnvironment) {
	const { post } = env;

	// ---- calls into the app -------------------------------------------------------------

	let nextRequest = 1;
	const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

	function call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
		const requestId = nextRequest++;
		return new Promise<T>((resolve, reject) => {
			pending.set(requestId, { resolve: resolve as (v: unknown) => void, reject });
			post({ type: 'call', requestId, method, args: toPlain(args) as unknown[] });
		});
	}

	/** A call that needs no answer. */
	function notify(method: string, ...args: unknown[]): void {
		post({ type: 'call', requestId: 0, method, args: toPlain(args) as unknown[] });
	}

	// ---- shared state ----------------------------------------------------------------------

	let state: HostState = { settings: {}, colorScheme: 'dark' };
	const defaults: Record<string, unknown> = { ...BUILTIN_DEFAULTS };
	const commands = new Map<string, { run: (...args: unknown[]) => unknown; owner: string }>();
	/** Mementos by "<extension id>:<scope>", mirrored so `get` stays synchronous. */
	const storage = new Map<string, string>();

	const events = {
		openDocument: new Emitter<HostDocument>(),
		changeDocument: new Emitter<unknown>(),
		closeDocument: new Emitter<HostDocument>(),
		saveDocument: new Emitter<HostDocument>(),
		willSaveDocument: new Emitter<unknown>(),
		activeEditor: new Emitter<unknown>(),
		visibleEditors: new Emitter<unknown[]>(),
		selection: new Emitter<unknown>(),
		editorOptions: new Emitter<unknown>(),
		visibleRanges: new Emitter<unknown>(),
		configuration: new Emitter<{ affectsConfiguration(section: string): boolean }>(),
		workspaceFolders: new Emitter<unknown>(),
		colorTheme: new Emitter<unknown>(),
		diagnostics: new Emitter<{ uris: Uri[] }>(),
		tabs: new Emitter<unknown>(),
		tabGroups: new Emitter<unknown>(),
		never: new Emitter<unknown>()
	};

	// ---- documents --------------------------------------------------------------------------

	class HostDocument {
		readonly uri: Uri;
		readonly fileName: string;
		readonly isUntitled = false;
		readonly encoding = 'utf8';
		readonly notebook = undefined;
		languageId: string;
		version: number;
		isDirty: boolean;
		isClosed = false;
		eol: number;
		#text = '';
		#starts: number[] | undefined;

		constructor(data: DocumentData) {
			this.uri = Uri.file(data.path);
			this.fileName = data.path;
			this.languageId = data.languageId;
			this.version = data.version;
			this.isDirty = data.dirty;
			this.eol = data.eol === 'crlf' ? 2 : 1;
			this.text = data.text;
		}

		get text() {
			return this.#text;
		}
		set text(value: string) {
			this.#text = value;
			this.#starts = undefined;
		}
		get #lineStarts() {
			if (!this.#starts) {
				const starts = [0];
				for (let i = 0; i < this.#text.length; i++) if (this.#text.charCodeAt(i) === 10) starts.push(i + 1);
				this.#starts = starts;
			}
			return this.#starts;
		}
		get lineCount() {
			return this.#lineStarts.length;
		}
		validatePosition(p: Position): Position {
			const line = Math.max(0, Math.min(p.line, this.lineCount - 1));
			const start = this.#lineStarts[line]!;
			const end = line + 1 < this.lineCount ? this.#lineStarts[line + 1]! - 1 : this.#text.length;
			return new Position(line, Math.max(0, Math.min(p.character, end - start)));
		}
		validateRange(r: Range): Range {
			return new Range(this.validatePosition(r.start), this.validatePosition(r.end));
		}
		offsetAt(p: Position): number {
			const v = this.validatePosition(p);
			return this.#lineStarts[v.line]! + v.character;
		}
		positionAt(offset: number): Position {
			const o = Math.max(0, Math.min(offset, this.#text.length));
			const starts = this.#lineStarts;
			let lo = 0;
			let hi = starts.length - 1;
			while (lo < hi) {
				const mid = (lo + hi + 1) >> 1;
				if (starts[mid]! <= o) lo = mid;
				else hi = mid - 1;
			}
			return new Position(lo, o - starts[lo]!);
		}
		getText(range?: Range): string {
			if (!range) return this.#text;
			return this.#text.slice(this.offsetAt(range.start), this.offsetAt(range.end));
		}
		lineAt(lineOrPosition: number | Position) {
			const line = typeof lineOrPosition === 'number' ? lineOrPosition : lineOrPosition.line;
			if (line < 0 || line >= this.lineCount) throw new Error(`Illegal value for line: ${line}`);
			const start = this.#lineStarts[line]!;
			const end = line + 1 < this.lineCount ? this.#lineStarts[line + 1]! - 1 : this.#text.length;
			const text = this.#text.slice(start, end);
			const first = text.length - text.trimStart().length;
			return {
				lineNumber: line,
				text,
				range: new Range(line, 0, line, text.length),
				rangeIncludingLineBreak: line + 1 < this.lineCount ? new Range(line, 0, line + 1, 0) : new Range(line, 0, line, text.length),
				firstNonWhitespaceCharacterIndex: first,
				isEmptyOrWhitespace: first === text.length
			};
		}
		getWordRangeAtPosition(position: Position, regex?: RegExp): Range | undefined {
			const p = this.validatePosition(position);
			const text = this.lineAt(p.line).text;
			const re = new RegExp((regex ?? DEFAULT_WORD).source, `${(regex ?? DEFAULT_WORD).flags.replace('g', '')}g`);
			for (const m of text.matchAll(re)) {
				const start = m.index ?? 0;
				const end = start + m[0].length;
				if (start <= p.character && p.character <= end && m[0].length) return new Range(p.line, start, p.line, end);
			}
			return undefined;
		}
		save() {
			return call<boolean>('saveDocument', this.fileName);
		}
	}

	const documents = new Map<string, HostDocument>();
	const documentOf = (uriOrPath: unknown) => documents.get(keyOf(pathOf(uriOrPath)));

	function applyChanges(doc: HostDocument, changes: TextChange[]) {
		const contentChanges = [];
		for (const change of changes) {
			const range = new Range(doc.positionAt(change.from), doc.positionAt(change.to));
			contentChanges.push({ range, rangeOffset: change.from, rangeLength: change.to - change.from, text: change.insert });
			doc.text = doc.text.slice(0, change.from) + change.insert + doc.text.slice(change.to);
		}
		return contentChanges;
	}

	// ---- editors -------------------------------------------------------------------------------

	class HostEditor {
		selections: Selection[] = [new Selection(0, 0, 0, 0)];
		options = { tabSize: 4, insertSpaces: true, cursorStyle: 1, lineNumbers: 1 };
		readonly viewColumn = 1;
		constructor(readonly document: HostDocument) {}
		get selection() {
			return this.selections[0]!;
		}
		set selection(s: Selection) {
			this.selections = [s];
			notify('setSelections', this.document.fileName, [rangeData(s, true)]);
		}
		get visibleRanges() {
			return [new Range(0, 0, this.document.lineCount, 0)];
		}
		async edit(callback: (builder: unknown) => void, _options?: unknown) {
			const edits: EditData[] = [];
			const path = this.document.fileName;
			const at = (where: Position | Range) => (where instanceof Range || Range.isRange(where) ? rangeData(where) : rangeData(new Range(where, where)));
			callback({
				replace: (where: Position | Range, text: string) => edits.push({ path, range: at(where), newText: String(text) }),
				insert: (where: Position, text: string) => edits.push({ path, range: at(where), newText: String(text) }),
				delete: (where: Range) => edits.push({ path, range: at(where), newText: '' }),
				setEndOfLine: () => undefined
			});
			if (!edits.length) return true;
			return call<boolean>('applyEdits', edits);
		}
		async insertSnippet(snippet: SnippetString | string, where?: Position | Range | readonly (Position | Range)[]) {
			const text = plainSnippet(typeof snippet === 'string' ? snippet : snippet.value);
			const targets = where === undefined ? this.selections : Array.isArray(where) ? where : [where];
			const path = this.document.fileName;
			const edits = (targets as (Position | Range)[]).map((t) => ({ path, range: Range.isRange(t) ? rangeData(t) : rangeData(new Range(t, t)), newText: text }));
			return call<boolean>('applyEdits', edits);
		}
		setDecorations(type: { key?: string }, items: readonly (Range | { range: Range })[]) {
			if (!type?.key) return;
			post({ type: 'decorations', path: this.document.fileName, key: type.key, ranges: (items ?? []).map((i) => rangeData(Range.isRange(i) ? i : i.range)) });
		}
		revealRange(range: Range) {
			notify('reveal', this.document.fileName, rangeData(range));
		}
		show() {
			notify('openFile', this.document.fileName);
		}
		hide() {}
	}

	const editors = new Map<string, HostEditor>();
	let activeEditor: HostEditor | undefined;

	function editorFor(doc: HostDocument): HostEditor {
		const key = keyOf(doc.fileName);
		let editor = editors.get(key);
		if (!editor || editor.document !== doc) {
			editor = new HostEditor(doc);
			editors.set(key, editor);
		}
		return editor;
	}

	function setEditor(data: EditorData | null) {
		const doc = data ? documentOf(data.path) : undefined;
		const editor = doc ? editorFor(doc) : undefined;
		const changedEditor = editor !== activeEditor;
		if (editor && data) {
			const selections = data.selections.map(([al, ac, hl, hc]) => new Selection(al, ac, hl, hc));
			const changedSelection = selections.length !== editor.selections.length || selections.some((s, i) => !s.isEqual(editor.selections[i]!) || !s.anchor.isEqual(editor.selections[i]!.anchor));
			editor.selections = selections.length ? selections : [new Selection(0, 0, 0, 0)];
			const options = { ...editor.options, tabSize: data.tabSize, insertSpaces: data.insertSpaces };
			const changedOptions = options.tabSize !== editor.options.tabSize || options.insertSpaces !== editor.options.insertSpaces;
			editor.options = options;
			activeEditor = editor;
			if (changedEditor) {
				events.activeEditor.fire(editor);
				events.visibleEditors.fire([editor]);
			}
			if (changedSelection || changedEditor) events.selection.fire({ textEditor: editor, selections: editor.selections, kind: undefined });
			if (changedOptions) events.editorOptions.fire({ textEditor: editor, options });
		} else if (changedEditor) {
			activeEditor = undefined;
			events.activeEditor.fire(undefined);
			events.visibleEditors.fire([]);
		}
	}

	// ---- conversions ---------------------------------------------------------------------------

	function rangeData(r: Range, selection = false): RangeData {
		if (selection && r instanceof Selection) return [r.anchor.line, r.anchor.character, r.active.line, r.active.character];
		return [r.start.line, r.start.character, r.end.line, r.end.character];
	}

	function pathOf(uri: unknown): string {
		if (uri instanceof Uri) return uri.fsPath;
		if (typeof uri === 'string') return /^[a-z][\w+.-]+:\/\//i.test(uri) ? Uri.parse(uri).fsPath : uri;
		const u = uri as { fsPath?: string; uri?: unknown; path?: string; scheme?: string } | undefined;
		if (u?.uri) return pathOf(u.uri);
		if (u?.scheme && u.path !== undefined) return Uri.from(u as { scheme: string; path: string }).fsPath;
		return String(u?.fsPath ?? '');
	}

	/** Plain data for messages: no functions, classes or proxies (they cannot be cloned). */
	function toPlain(value: unknown, depth = 0): unknown {
		if (value === null || value === undefined) return value;
		const type = typeof value;
		if (type === 'string' || type === 'number' || type === 'boolean') return value;
		if (type !== 'object' || depth > 24) return undefined;
		if (value instanceof Uri) return value.toJSON();
		if (ArrayBuffer.isView(value)) return Array.from(value as Uint8Array);
		if (Array.isArray(value)) return value.map((v) => toPlain(v, depth + 1) ?? null);
		if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [String(k), toPlain(v, depth + 1)]));
		if (value instanceof Set) return [...value].map((v) => toPlain(v, depth + 1));
		if (value instanceof Position) return { line: value.line, character: value.character };
		if (value instanceof Range) return { start: toPlain(value.start), end: toPlain(value.end) };
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			const plain = toPlain(v, depth + 1);
			if (plain !== undefined) out[k] = plain;
		}
		return out;
	}

	function markdownOf(value: unknown): string | undefined {
		if (value === undefined || value === null) return undefined;
		if (typeof value === 'string') return value;
		if (value instanceof MarkdownString) return value.value;
		const v = value as { value?: string; language?: string };
		if (typeof v.language === 'string' && typeof v.value === 'string') return `\`\`\`${v.language}\n${v.value}\n\`\`\``;
		if (typeof v.value === 'string') return v.value;
		return undefined;
	}

	function locationsOf(result: unknown): LocationData[] {
		const list = result ? (Array.isArray(result) ? result : [result]) : [];
		const out: LocationData[] = [];
		for (const item of list) {
			const link = item as { targetUri?: Uri; targetRange?: Range; targetSelectionRange?: Range; uri?: Uri; range?: Range };
			if (link?.targetUri) out.push({ path: pathOf(link.targetUri), range: rangeData(link.targetSelectionRange ?? link.targetRange!) });
			else if (link?.uri && link.range) out.push({ path: pathOf(link.uri), range: rangeData(link.range) });
		}
		return out;
	}

	function editsOf(edit: WorkspaceEdit | undefined | null): EditData[] {
		if (!edit || typeof edit.entries !== 'function') return [];
		return edit.entries().flatMap(([uri, edits]) => edits.map((e) => ({ path: pathOf(uri), range: rangeData(e.range), newText: e.newText })));
	}

	// ---- document selectors and language features ------------------------------------------

	function score(selector: unknown, doc: HostDocument): number {
		if (!selector) return 0;
		if (Array.isArray(selector)) return Math.max(0, ...selector.map((s) => score(s, doc)));
		if (typeof selector === 'string') return selector === doc.languageId ? 10 : selector === '*' ? 5 : 0;
		const filter = selector as { language?: string; scheme?: string; pattern?: string | RelativePattern; notebookType?: string };
		if (filter.notebookType) return 0;
		let result = 5;
		if (filter.language) {
			if (filter.language === doc.languageId) result = 10;
			else if (filter.language !== '*') return 0;
		}
		if (filter.scheme && filter.scheme !== '*' && filter.scheme !== 'file') return 0;
		if (filter.pattern) {
			const matched = typeof filter.pattern === 'string' ? matchGlob(filter.pattern, doc.fileName) : matchGlob(filter.pattern.pattern, doc.fileName, filter.pattern.base);
			if (!matched) return 0;
			result = Math.max(result, 10);
		}
		return result;
	}

	interface Registration {
		feature: string;
		selector: unknown;
		provider: Record<string, (...args: unknown[]) => unknown>;
		extension: string;
		triggers?: string[];
	}
	const registrations: Registration[] = [];

	function registerProvider(extension: string, feature: string, selector: unknown, provider: unknown, triggers?: string[]) {
		const registration: Registration = { feature, selector, provider: provider as Registration['provider'], extension, triggers };
		registrations.push(registration);
		if (triggers?.length) postTriggers();
		return new Disposable(() => {
			const at = registrations.indexOf(registration);
			if (at >= 0) registrations.splice(at, 1);
			if (triggers?.length) postTriggers();
		});
	}

	function postTriggers() {
		const characters = [...new Set(registrations.filter((r) => r.feature === 'completion').flatMap((r) => r.triggers ?? []))];
		post({ type: 'completionTriggers', characters });
	}

	/** Calls a provider; a failing one logs and gives nothing. */
	async function attempt<T>(registration: Registration, method: string, ...args: unknown[]): Promise<T | undefined> {
		const fn = registration.provider?.[method];
		if (typeof fn !== 'function') return undefined;
		try {
			return (await fn.apply(registration.provider, args)) as T;
		} catch (error) {
			const message = errorText(error);
			if (!/cancel/i.test(message)) post({ type: 'log', id: registration.extension, level: 'warn', message: `${method} failed: ${message}` });
			return undefined;
		}
	}

	const FEATURE_METHOD: Record<string, [string, string]> = {
		definition: ['definition', 'provideDefinition'],
		declaration: ['declaration', 'provideDeclaration'],
		typeDefinition: ['typeDefinition', 'provideTypeDefinition'],
		implementation: ['implementation', 'provideImplementation'],
		references: ['references', 'provideReferences'],
		documentHighlights: ['documentHighlights', 'provideDocumentHighlights']
	};

	let lastCompletion: { registration: Registration; item: unknown }[] = [];

	async function provide(request: ProvideRequest): Promise<unknown> {
		const doc = request.path ? documentOf(request.path) : undefined;
		if (request.path && !doc && request.feature !== 'workspaceSymbols') return null;
		const position = request.position ? new Position(request.position[0], request.position[1]) : undefined;
		const token = new CancellationTokenSource().token;
		const matching = (feature: string) =>
			registrations.filter((r) => r.feature === feature && (!doc || feature === 'workspaceSymbols' || score(r.selector, doc) > 0)).sort((a, b) => (doc ? score(b.selector, doc) - score(a.selector, doc) : 0));

		switch (request.feature) {
			case 'definition':
			case 'declaration':
			case 'typeDefinition':
			case 'implementation':
			case 'references': {
				const [feature, method] = FEATURE_METHOD[request.feature]!;
				const extra = request.feature === 'references' ? [{ includeDeclaration: request.argument !== false }] : [];
				const results = await Promise.all(matching(feature).map((r) => attempt(r, method, doc, position, ...extra, token)));
				const seen = new Set<string>();
				return results
					.flatMap(locationsOf)
					.filter((l) => {
						const key = `${keyOf(l.path)}:${l.range.join(',')}`;
						return !seen.has(key) && !!seen.add(key);
					});
			}
			case 'documentHighlights': {
				for (const r of matching('documentHighlights')) {
					const result = await attempt<{ range: Range; kind?: number }[]>(r, 'provideDocumentHighlights', doc, position, token);
					if (result?.length) return result.map((h) => ({ range: rangeData(h.range), kind: h.kind ?? 0 }));
				}
				return [];
			}
			case 'hover': {
				const results = await Promise.all(matching('hover').map((r) => attempt<{ contents: unknown[]; range?: Range }>(r, 'provideHover', doc, position, token)));
				const contents: string[] = [];
				let range: RangeData | undefined;
				for (const hover of results) {
					if (!hover) continue;
					for (const c of hover.contents ?? []) {
						const md = markdownOf(c);
						if (md?.trim()) contents.push(md);
					}
					if (!range && hover.range) range = rangeData(hover.range);
				}
				return contents.length ? ({ contents, range } satisfies HoverData) : null;
			}
			case 'completion': {
				const trigger = (request.argument as { triggerCharacter?: string } | undefined)?.triggerCharacter;
				const all = matching('completion').filter((r) => !trigger || r.triggers?.includes(trigger));
				const context = { triggerKind: trigger ? 1 : 0, triggerCharacter: trigger };
				const results = await Promise.all(all.map(async (r) => ({ r, result: await attempt<unknown>(r, 'provideCompletionItems', doc, position, token, context) })));
				lastCompletion = [];
				const items: CompletionData[] = [];
				let incomplete = false;
				for (const { r, result } of results) {
					if (!result) continue;
					const list = Array.isArray(result) ? result : ((result as CompletionList).items ?? []);
					if (!Array.isArray(result) && (result as CompletionList).isIncomplete) incomplete = true;
					for (const item of list.slice(0, 3000)) {
						const data = completionData(item, lastCompletion.length);
						if (!data) continue;
						lastCompletion.push({ registration: r, item });
						items.push(data);
					}
				}
				return { items, incomplete };
			}
			case 'resolveCompletion': {
				const entry = lastCompletion[Number(request.argument)];
				if (!entry) return null;
				const resolved = (await attempt(entry.registration, 'resolveCompletionItem', entry.item, token)) ?? entry.item;
				const data = completionData(resolved, Number(request.argument));
				return data ? { detail: data.detail, documentation: data.documentation, additionalEdits: data.additionalEdits } : null;
			}
			case 'documentSymbols': {
				for (const r of matching('documentSymbols')) {
					const result = await attempt<unknown[]>(r, 'provideDocumentSymbols', doc, token);
					if (result?.length) return symbolsOf(result);
				}
				return [];
			}
			case 'workspaceSymbols': {
				const results = await Promise.all(matching('workspaceSymbols').map((r) => attempt<unknown[]>(r, 'provideWorkspaceSymbols', String(request.argument ?? ''), token)));
				return results.flatMap((r) => (r ? symbolsOf(r) : [])).slice(0, 500);
			}
			case 'prepareRename': {
				const providers = matching('rename');
				if (!providers.length) return null;
				for (const r of providers) {
					if (typeof r.provider.prepareRename !== 'function') return { range: null };
					try {
						const result = (await r.provider.prepareRename(doc, position, token)) as Range | { range: Range; placeholder: string } | undefined;
						if (!result) continue;
						if (Range.isRange(result)) return { range: rangeData(result), placeholder: doc!.getText(result) };
						return { range: rangeData(result.range), placeholder: result.placeholder };
					} catch (error) {
						return { error: error instanceof Error ? error.message : String(error) };
					}
				}
				return { error: 'This element cannot be renamed.' };
			}
			case 'rename': {
				for (const r of matching('rename')) {
					try {
						const edit = (await r.provider.provideRenameEdits?.(doc, position, String(request.argument), token)) as WorkspaceEdit | undefined;
						if (edit) return { edits: editsOf(edit) };
					} catch (error) {
						return { error: error instanceof Error ? error.message : String(error) };
					}
				}
				return null;
			}
			case 'formatting': {
				const options = { tabSize: 4, insertSpaces: true, ...(request.argument as object) };
				for (const r of matching('formatting')) {
					const edits = await attempt<TextEdit[]>(r, 'provideDocumentFormattingEdits', doc, options, token);
					if (edits) return edits.map((e) => ({ path: doc!.fileName, range: rangeData(e.range), newText: e.newText }));
				}
				return null;
			}
			case 'signatureHelp': {
				const trigger = (request.argument as { triggerCharacter?: string } | undefined)?.triggerCharacter;
				const context = { triggerKind: trigger ? 2 : 1, triggerCharacter: trigger, isRetrigger: false, activeSignatureHelp: undefined };
				for (const r of matching('signatureHelp')) {
					if (trigger && r.triggers?.length && !r.triggers.includes(trigger)) continue;
					const help = await attempt<{ signatures: { label: string; documentation?: unknown; parameters?: { label: string | [number, number]; documentation?: unknown }[]; activeParameter?: number }[]; activeSignature?: number; activeParameter?: number }>(
						r,
						'provideSignatureHelp',
						doc,
						position,
						token,
						context
					);
					const signature = help?.signatures?.[help.activeSignature ?? 0];
					if (signature)
						return {
							label: signature.label,
							documentation: markdownOf(signature.documentation),
							parameters: (signature.parameters ?? []).map((p) => ({ label: p.label, documentation: markdownOf(p.documentation) })),
							activeParameter: signature.activeParameter ?? help!.activeParameter ?? 0
						} satisfies SignatureData;
				}
				return null;
			}
		}
		return null;
	}

	function completionData(item: unknown, index: number): CompletionData | undefined {
		const c = item as {
			label?: string | { label: string };
			kind?: number;
			detail?: string;
			documentation?: unknown;
			insertText?: string | SnippetString;
			textEdit?: TextEdit;
			range?: Range | { inserting: Range; replacing: Range };
			filterText?: string;
			sortText?: string;
			preselect?: boolean;
			additionalTextEdits?: TextEdit[];
		};
		const label = typeof c?.label === 'string' ? c.label : c?.label?.label;
		if (!label) return undefined;
		let insert: string | SnippetString = c.textEdit?.newText ?? c.insertText ?? label;
		const snippet = insert instanceof SnippetString || (typeof insert === 'object' && insert !== null && 'value' in insert);
		if (snippet) insert = (insert as SnippetString).value;
		const range = c.textEdit?.range ?? (c.range && Range.isRange(c.range) ? c.range : (c.range as { replacing?: Range } | undefined)?.replacing);
		return {
			label,
			kind: c.kind,
			detail: c.detail,
			documentation: markdownOf(c.documentation),
			insertText: String(insert),
			snippet: snippet || undefined,
			range: range ? rangeData(range) : undefined,
			filterText: c.filterText,
			sortText: c.sortText,
			preselect: c.preselect,
			additionalEdits: c.additionalTextEdits?.length ? c.additionalTextEdits.map((e) => ({ path: '', range: rangeData(e.range), newText: e.newText })) : undefined,
			index
		};
	}

	function symbolsOf(list: unknown[]): SymbolData[] {
		const out: SymbolData[] = [];
		const visit = (s: unknown, depth: number) => {
			if (s instanceof DocumentSymbol || (s && typeof s === 'object' && 'selectionRange' in s)) {
				const d = s as DocumentSymbol;
				out.push({ name: d.name, kind: d.kind, detail: d.detail, range: rangeData(d.range), selectionRange: rangeData(d.selectionRange), depth });
				for (const child of d.children ?? []) visit(child, depth + 1);
			} else if (s instanceof SymbolInformation || (s && typeof s === 'object' && 'location' in s)) {
				const i = s as SymbolInformation;
				const range = i.location?.range ? rangeData(i.location.range) : ([0, 0, 0, 0] as RangeData);
				out.push({ name: i.name, kind: i.kind, path: i.location?.uri ? pathOf(i.location.uri) : undefined, range, selectionRange: range, depth: 0, container: i.containerName });
			}
		};
		for (const s of list) visit(s, 0);
		return out;
	}

	// ---- diagnostics -------------------------------------------------------------------------

	const collections = new Set<{ entries: Map<string, { uri: Uri; items: unknown[] }> }>();
	let collectionCount = 0;

	function diagnosticData(d: unknown): DiagnosticData | undefined {
		const x = d as { range?: Range; severity?: number; message?: string; source?: string; code?: unknown; tags?: number[] };
		if (!x?.range || typeof x.message !== 'string') return undefined;
		const code = x.code && typeof x.code === 'object' ? (x.code as { value: unknown }).value : x.code;
		return { range: rangeData(x.range), severity: x.severity ?? 0, message: x.message, source: x.source, code: code === undefined ? undefined : String(code), tags: x.tags };
	}

	function createDiagnosticCollection(extension: string, name?: string) {
		const owner = `${extension}:${name ?? 'diagnostics'}:${++collectionCount}`;
		const entries = new Map<string, { uri: Uri; items: unknown[] }>();
		const record = { entries };
		collections.add(record);
		let dirty = new Map<string, Uri>();
		let scheduled = false;
		const flush = () => {
			scheduled = false;
			const changed = [...dirty];
			dirty = new Map();
			post({
				type: 'diagnostics',
				owner,
				entries: changed.map(([key, uri]) => [uri.fsPath, (entries.get(key)?.items ?? []).map(diagnosticData).filter((x): x is DiagnosticData => !!x)])
			});
			events.diagnostics.fire({ uris: changed.map(([, uri]) => uri) });
		};
		const touch = (key: string, uri?: Uri) => {
			const known = uri ?? entries.get(key)?.uri;
			if (known) dirty.set(key, known);
			if (!scheduled) {
				scheduled = true;
				setTimeout(flush, 30);
			}
		};
		const uriOf = (u: unknown) => (u instanceof Uri ? u : Uri.file(pathOf(u)));
		const collection = {
			name: name ?? '',
			set(a: unknown, b?: unknown[]) {
				if (Array.isArray(a) && b === undefined) {
					for (const [uri, items] of a as [unknown, unknown[] | undefined][]) {
						const u = uriOf(uri);
						const key = keyOf(u.fsPath);
						const prev = entries.get(key)?.items ?? [];
						if (items) entries.set(key, { uri: u, items: [...prev, ...items] });
						else entries.delete(key);
						touch(key, u);
					}
					return;
				}
				const u = uriOf(a);
				const key = keyOf(u.fsPath);
				if (b && b.length) entries.set(key, { uri: u, items: [...b] });
				else entries.delete(key);
				touch(key, u);
			},
			delete(uri: unknown) {
				const u = uriOf(uri);
				const key = keyOf(u.fsPath);
				entries.delete(key);
				touch(key, u);
			},
			clear() {
				for (const key of entries.keys()) touch(key);
				entries.clear();
			},
			forEach(cb: (uri: Uri, items: unknown[], c: unknown) => void, thisArg?: unknown) {
				for (const { uri, items } of entries.values()) cb.call(thisArg, uri, items, collection);
			},
			get: (uri: unknown) => entries.get(keyOf(uriOf(uri).fsPath))?.items,
			has: (uri: unknown) => entries.has(keyOf(uriOf(uri).fsPath)),
			dispose() {
				collection.clear();
				collections.delete(record);
				setTimeout(() => post({ type: 'diagnostics', owner, entries: [], clear: true }), 40);
			},
			*[Symbol.iterator]() {
				for (const { uri, items } of entries.values()) yield [uri, items];
			}
		};
		return collection;
	}

	function getDiagnostics(uri?: unknown) {
		if (uri !== undefined) {
			const key = keyOf(pathOf(uri));
			return [...collections].flatMap((c) => c.entries.get(key)?.items ?? []);
		}
		const all = new Map<string, [Uri, unknown[]]>();
		for (const c of collections)
			for (const [key, { uri: u, items }] of c.entries) {
				const entry = all.get(key) ?? [u, []];
				entry[1].push(...items);
				all.set(key, entry);
			}
		return [...all.values()];
	}

	// ---- decorations ------------------------------------------------------------------------

	let decorationCount = 0;
	const CSS: Record<string, string> = {
		backgroundColor: 'background-color',
		color: 'color',
		border: 'border',
		borderColor: 'border-color',
		borderStyle: 'border-style',
		borderWidth: 'border-width',
		borderRadius: 'border-radius',
		borderSpacing: 'border-spacing',
		outline: 'outline',
		outlineColor: 'outline-color',
		outlineStyle: 'outline-style',
		outlineWidth: 'outline-width',
		fontStyle: 'font-style',
		fontWeight: 'font-weight',
		fontFamily: 'font-family',
		fontSize: 'font-size',
		textDecoration: 'text-decoration',
		cursor: 'cursor',
		opacity: 'opacity',
		letterSpacing: 'letter-spacing',
		margin: 'margin',
		width: 'width',
		height: 'height'
	};

	function cssOf(options: Record<string, unknown> | undefined): Record<string, string> {
		const css: Record<string, string> = {};
		for (const [key, value] of Object.entries(options ?? {})) {
			const prop = CSS[key];
			if (!prop) continue;
			if (typeof value === 'string' || typeof value === 'number') css[prop] = String(value);
			// Theme colors have no CreaCore equivalent: the nearest design token, else nothing.
			else if (value && typeof value === 'object' && 'id' in value) {
				const id = String((value as { id: unknown }).id);
				const token = /error/i.test(id) ? 'var(--cc-danger)' : /warning/i.test(id) ? 'var(--cc-warning)' : /info/i.test(id) ? 'var(--cc-info)' : /foreground/i.test(id) ? 'var(--cc-fg-muted)' : undefined;
				if (token) css[prop] = token;
			}
		}
		return css;
	}

	function decorationStyle(options: Record<string, unknown>): DecorationStyle {
		const themed = { ...options, ...((options[state.colorScheme] as Record<string, unknown> | undefined) ?? {}) };
		const part = (p: unknown) => (p && typeof p === 'object' ? { contentText: typeof (p as { contentText?: unknown }).contentText === 'string' ? (p as { contentText: string }).contentText : undefined, css: cssOf(p as Record<string, unknown>) } : undefined);
		return { isWholeLine: !!options.isWholeLine, css: cssOf(themed), before: part(themed.before), after: part(themed.after) };
	}

	// ---- configuration ----------------------------------------------------------------------

	function readSetting(full: string): unknown {
		if (full in state.settings) return state.settings[full];
		if (full in defaults) return defaults[full];
		// "a" holds the values of "a.b", "a.c" ... as an object.
		const prefix = `${full}.`;
		const keys = [...new Set([...Object.keys(defaults), ...Object.keys(state.settings)])].filter((k) => k.startsWith(prefix));
		if (!keys.length) return undefined;
		const out: Record<string, unknown> = {};
		for (const k of keys) {
			const parts = k.slice(prefix.length).split('.');
			let target = out;
			for (const p of parts.slice(0, -1)) target = (target[p] ??= {}) as Record<string, unknown>;
			target[parts.at(-1)!] = k in state.settings ? state.settings[k] : defaults[k];
		}
		return out;
	}

	function configuration(section?: string) {
		const prefix = section ? `${section}.` : '';
		const methods = {
			get<T>(key: string, fallback?: T): T | undefined {
				const v = readSetting(prefix + key);
				return (v === undefined ? fallback : structuredCopy(v)) as T | undefined;
			},
			has: (key: string) => readSetting(prefix + key) !== undefined,
			inspect: (key: string) => ({ key: prefix + key, defaultValue: defaults[prefix + key], globalValue: state.settings[prefix + key], workspaceValue: undefined, workspaceFolderValue: undefined }),
			update: (key: string, value: unknown) => call('updateSetting', prefix + key, value)
		};
		return new Proxy(methods, {
			get(target, prop) {
				if (typeof prop === 'symbol') return undefined;
				if (prop in target) return target[prop as keyof typeof target];
				return structuredCopy(readSetting(prefix + prop));
			},
			has: (target, prop) => typeof prop === 'string' && (prop in target || readSetting(prefix + prop) !== undefined)
		});
	}

	function structuredCopy<T>(v: T): T {
		return v && typeof v === 'object' ? (JSON.parse(JSON.stringify(v)) as T) : v;
	}

	// ---- stand-ins for what is missing ----------------------------------------------------------

	/**
	 * A value for any missing part of the API: callable, constructible, with
	 * any property; calls return another stand-in, which is also a
	 * disposable. `then` is absent so awaiting it does not hang.
	 */
	function standIn(name: string, report: (api: string) => void): unknown {
		const target = function () {} as unknown as object;
		return new Proxy(target, {
			get(_t, prop) {
				if (prop === 'then' || prop === 'toJSON') return undefined;
				if (prop === 'dispose') return () => undefined;
				if (prop === 'length') return 0;
				if (prop === Symbol.toPrimitive) return () => '';
				if (prop === Symbol.iterator) return function* () {};
				if (typeof prop === 'symbol') return undefined;
				if (/^on[A-Z]/.test(prop)) return events.never.event;
				return standIn(`${name}.${prop}`, report);
			},
			apply() {
				report(name);
				return standIn(`${name}()`, () => undefined);
			},
			construct() {
				report(`new ${name}`);
				return standIn(`new ${name}`, () => undefined) as object;
			}
		});
	}

	/** Wraps a namespace so unknown members become stand-ins. */
	function soft<T extends object>(name: string, impl: T, report: (api: string) => void): T {
		return new Proxy(impl, {
			get(t, prop, receiver) {
				if (prop in t || typeof prop === 'symbol' || prop === 'then' || prop === 'toJSON') return Reflect.get(t, prop, receiver);
				return standIn(`${name}.${String(prop)}`, report);
			}
		});
	}

	// ---- workspace folders and files -------------------------------------------------------

	const folderName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p;
	const workspaceFolder = () => (state.workspaceFolder ? { uri: Uri.file(state.workspaceFolder), name: folderName(state.workspaceFolder), index: 0 } : undefined);

	const watchers = new Set<{ pattern: unknown; create: Emitter<Uri>; change: Emitter<Uri>; delete: Emitter<Uri>; ignore: [boolean, boolean, boolean] }>();

	function watcherMatches(pattern: unknown, path: string): boolean {
		if (typeof pattern === 'string') return matchGlob(pattern, path, state.workspaceFolder && !pattern.startsWith('**') ? state.workspaceFolder : undefined) || matchGlob(pattern, path);
		const rel = pattern as RelativePattern;
		return !!rel?.pattern && matchGlob(rel.pattern, path, rel.base ?? pathOf(rel.baseUri));
	}

	function fileEvent(kind: 'create' | 'change' | 'delete', path: string) {
		const uri = Uri.file(path);
		for (const w of watchers) {
			if (!watcherMatches(w.pattern, path)) continue;
			if (kind === 'create' && !w.ignore[0]) w.create.fire(uri);
			if (kind === 'change' && !w.ignore[1]) w.change.fire(uri);
			if (kind === 'delete' && !w.ignore[2]) w.delete.fire(uri);
		}
	}

	const appFs: HostFileSystem = {
		readFile: async (path) => new Uint8Array(await call<number[]>('fs.readFile', path)),
		writeFile: (path, data) => call('fs.writeFile', path, Array.from(data)),
		stat: (path) => call<FileStatData>('fs.stat', path),
		readDirectory: (path) => call<[string, number][]>('fs.readDirectory', path),
		createDirectory: (path) => call('fs.createDirectory', path),
		delete: (path) => call('fs.delete', path),
		rename: (from, to) => call('fs.rename', from, to)
	};
	const files = env.fs ?? appFs;

	function tabs() {
		const list = [...documents.values()].map((doc) => ({
			input: new TabInputText(doc.uri),
			label: folderName(doc.fileName),
			isActive: activeEditor?.document === doc,
			isDirty: doc.isDirty,
			isPinned: false,
			isPreview: false,
			group: undefined as unknown
		}));
		const group = { tabs: list, isActive: true, viewColumn: 1, activeTab: list.find((t) => t.isActive) };
		for (const t of list) t.group = group;
		return [group];
	}

	// ---- extensions -------------------------------------------------------------------------

	interface Loaded {
		message: LoadMessage;
		module?: ExtensionModule;
		context: { subscriptions: { dispose(): unknown }[] };
		activated?: Promise<unknown>;
		exports?: unknown;
		error?: string;
	}
	const extensions = new Map<string, Loaded>();

	function extensionInfo(id: string) {
		const ext = [...extensions.values()].find((e) => e.message.id === id.toLowerCase());
		if (!ext) return undefined;
		return {
			id: ext.message.id,
			extensionUri: Uri.file(ext.message.extensionPath),
			extensionPath: ext.message.extensionPath,
			packageJSON: ext.message.manifest,
			extensionKind: 1,
			get isActive() {
				return !!ext.activated;
			},
			get exports() {
				return ext.exports;
			},
			activate: () => activate(ext.message.id).then(() => ext.exports)
		};
	}

	// ---- the vscode module of one extension ---------------------------------------------------

	function createApi(message: LoadMessage) {
		const id = message.id;
		const manifest = message.manifest as Record<string, unknown>;
		const reported = new Set<string>();
		const report = (api: string) => {
			if (reported.has(api)) return;
			reported.add(api);
			post({ type: 'unsupported', id, api });
		};
		const log = (level: 'info' | 'warn' | 'error', ...parts: unknown[]) =>
			post({ type: 'log', id, level, message: parts.map((p) => (p instanceof Error ? errorText(p) : typeof p === 'object' ? safeJson(p) : String(p))).join(' ') });
		const consoleShim: ConsoleLike = {
			log: (...a) => log('info', ...a),
			info: (...a) => log('info', ...a),
			debug: () => undefined,
			trace: () => undefined,
			warn: (...a) => log('warn', ...a),
			error: (...a) => log('error', ...a)
		};

		const message_ = (level: 'info' | 'warning' | 'error') =>
			async (text: string, ...rest: unknown[]) => {
				const items = rest.filter((r) => typeof r === 'string' || (r && typeof r === 'object' && 'title' in (r as object)));
				const titles = items.map((i) => (typeof i === 'string' ? i : String((i as { title: unknown }).title)));
				const chosen = await call<number | undefined>('message', level, String(text), titles);
				return chosen === undefined || chosen < 0 ? undefined : items[chosen];
			};

		const outputChannel = (name: string) => {
			const write = (level: string) => (t: unknown) => notify('output', name, level, String(t));
			return soft(
				'OutputChannel',
				{
					name,
					append: write('info'),
					appendLine: write('info'),
					replace: write('info'),
					clear: () => undefined,
					show: () => notify('showOutput'),
					hide: () => undefined,
					dispose: () => undefined,
					trace: () => undefined,
					debug: () => undefined,
					info: write('info'),
					warn: write('warn'),
					error: write('error'),
					logLevel: 3,
					onDidChangeLogLevel: events.never.event
				},
				report
			);
		};

		let statusCount = 0;
		const window = soft(
			'window',
			{
				showInformationMessage: message_('info'),
				showWarningMessage: message_('warning'),
				showErrorMessage: message_('error'),
				async showQuickPick(items: unknown, options: { placeHolder?: string; canPickMany?: boolean; title?: string } = {}) {
					const all = ((await items) ?? []) as (string | { label: string; description?: string; detail?: string; kind?: number })[];
					const list = all.filter((i) => typeof i === 'string' || i.kind !== -1);
					if (options.canPickMany) report('window.showQuickPick(canPickMany)');
					const shown = list.map((i) => (typeof i === 'string' ? { label: i } : { label: i.label, description: i.description ?? i.detail }));
					const index = await call<number | undefined>('quickPick', shown, options.placeHolder ?? options.title);
					if (index === undefined || index === null) return undefined;
					return options.canPickMany ? [list[index]] : list[index];
				},
				showInputBox: (options: { prompt?: string; value?: string; placeHolder?: string; password?: boolean; title?: string } = {}) =>
					call<string | undefined>('inputBox', { prompt: options.prompt, value: options.value, placeHolder: options.placeHolder, password: options.password, title: options.title }),
				async showOpenDialog(options: { canSelectFolders?: boolean; title?: string; openLabel?: string } = {}) {
					const path = await call<string | undefined>('openDialog', { folder: !!options.canSelectFolders, title: options.title ?? options.openLabel });
					return path ? [Uri.file(path)] : undefined;
				},
				async showSaveDialog(options: { title?: string } = {}) {
					const path = await call<string | undefined>('saveDialog', { title: options.title });
					return path ? Uri.file(path) : undefined;
				},
				createOutputChannel: (name: string) => outputChannel(name),
				createStatusBarItem(a?: unknown, b?: unknown, c?: unknown) {
					const itemId = typeof a === 'string' ? `${id}.${a}` : `${id}.${++statusCount}`;
					const alignment = (typeof a === 'string' ? b : a) ?? 1;
					const priority = (typeof a === 'string' ? c : b) ?? 0;
					let visible = false;
					const item: Record<string, unknown> = {
						id: itemId,
						alignment,
						priority,
						text: '',
						tooltip: undefined,
						command: undefined,
						name: undefined,
						color: undefined,
						backgroundColor: undefined,
						accessibilityInformation: undefined,
						show() {
							visible = true;
							sync();
						},
						hide() {
							visible = false;
							sync();
						},
						dispose() {
							visible = false;
							sync();
						}
					};
					const sync = () =>
						notify('statusBar', {
							id: itemId,
							visible,
							text: String(item.text ?? ''),
							tooltip: markdownOf(item.tooltip),
							command: typeof item.command === 'string' ? item.command : (item.command as { command?: string } | undefined)?.command,
							args: typeof item.command === 'object' ? (item.command as { arguments?: unknown[] })?.arguments : undefined,
							left: alignment !== 2,
							priority: Number(priority) || 0
						});
					return new Proxy(item, {
						set(t, p, v) {
							t[p as string] = v;
							if (visible) sync();
							return true;
						}
					});
				},
				async withProgress(options: { title?: string; location?: unknown }, task: (p: unknown, token: unknown) => Promise<unknown>) {
					const progressId = `${id}.progress.${++statusCount}`;
					if (options.title) notify('progress', progressId, options.title);
					try {
						return await task({ report: (v: { message?: string }) => v?.message && notify('progress', progressId, `${options.title ?? ''} ${v.message}`.trim()) }, new CancellationTokenSource().token);
					} finally {
						notify('progress', progressId, null);
					}
				},
				setStatusBarMessage(text: string) {
					notify('output', String(manifest.displayName ?? id), 'info', String(text));
					return new Disposable();
				},
				async showTextDocument(target: unknown, options?: { selection?: Range }) {
					const path = pathOf((target as { uri?: unknown })?.uri ?? target);
					await call('openFile', path, options?.selection ? rangeData(options.selection) : undefined);
					const doc = documentOf(path);
					return doc ? editorFor(doc) : activeEditor;
				},
				createTextEditorDecorationType(options: Record<string, unknown>) {
					const key = `${id}.decoration.${++decorationCount}`;
					post({ type: 'decorationType', key, style: decorationStyle(options ?? {}) });
					return { key, dispose: () => post({ type: 'decorationType', key, style: null }) };
				},
				get activeTextEditor() {
					return activeEditor;
				},
				get visibleTextEditors() {
					return activeEditor ? [activeEditor] : [];
				},
				get activeColorTheme() {
					return { kind: state.colorScheme === 'light' ? 1 : 2 };
				},
				get tabGroups() {
					return { all: tabs(), activeTabGroup: tabs()[0], onDidChangeTabs: events.tabs.event, onDidChangeTabGroups: events.tabGroups.event, close: async () => false };
				},
				onDidChangeActiveTextEditor: events.activeEditor.event,
				onDidChangeVisibleTextEditors: events.visibleEditors.event,
				onDidChangeTextEditorSelection: events.selection.event,
				onDidChangeTextEditorOptions: events.editorOptions.event,
				onDidChangeTextEditorVisibleRanges: events.visibleRanges.event,
				onDidChangeTextEditorViewColumn: events.never.event,
				onDidChangeActiveColorTheme: events.colorTheme.event,
				onDidChangeWindowState: events.never.event,
				onDidChangeActiveTerminal: events.never.event,
				onDidOpenTerminal: events.never.event,
				onDidCloseTerminal: events.never.event,
				onDidChangeVisibleNotebookEditors: events.never.event,
				onDidChangeActiveNotebookEditor: events.never.event,
				onDidChangeNotebookEditorSelection: events.never.event,
				visibleNotebookEditors: [],
				activeNotebookEditor: undefined,
				terminals: [],
				activeTerminal: undefined,
				state: { focused: true, active: true }
			},
			report
		);

		const fs = soft(
			'workspace.fs',
			{
				readFile: (uri: unknown) => files.readFile(pathOf(uri)),
				writeFile: (uri: unknown, content: Uint8Array) => files.writeFile(pathOf(uri), content),
				stat: (uri: unknown) => files.stat(pathOf(uri)),
				readDirectory: (uri: unknown) => files.readDirectory(pathOf(uri)),
				createDirectory: (uri: unknown) => files.createDirectory(pathOf(uri)),
				delete: (uri: unknown, options?: { recursive?: boolean }) => files.delete(pathOf(uri), !!options?.recursive),
				rename: (from: unknown, to: unknown, options?: { overwrite?: boolean }) => files.rename(pathOf(from), pathOf(to), !!options?.overwrite),
				copy: async (from: unknown, to: unknown) => files.writeFile(pathOf(to), await files.readFile(pathOf(from))),
				isWritableFileSystem: (scheme: string) => scheme === 'file'
			},
			report
		);

		const workspace = soft(
			'workspace',
			{
				fs,
				getConfiguration: (section?: string) => configuration(section),
				onDidChangeConfiguration: events.configuration.event,
				get workspaceFolders() {
					const folder = workspaceFolder();
					return folder ? [folder] : undefined;
				},
				get rootPath() {
					return state.workspaceFolder;
				},
				get name() {
					return state.workspaceFolder ? folderName(state.workspaceFolder) : undefined;
				},
				workspaceFile: undefined,
				get textDocuments() {
					return [...documents.values()];
				},
				notebookDocuments: [],
				async openTextDocument(arg?: unknown) {
					if (arg && typeof arg === 'object' && !(arg instanceof Uri) && ('content' in arg || 'language' in arg)) {
						const o = arg as { content?: string; language?: string };
						return new HostDocument({ path: `/untitled-${Date.now()}`, languageId: o.language ?? 'plaintext', version: 1, text: o.content ?? '', dirty: false, eol: 'lf' });
					}
					const path = pathOf(arg);
					const open = documentOf(path);
					if (open) return open;
					const data = await call<DocumentData>('readDocument', path);
					return new HostDocument(data);
				},
				asRelativePath(arg: unknown, includeFolder?: boolean) {
					const path = pathOf(arg);
					const root = state.workspaceFolder;
					if (!root || !keyOf(path).startsWith(`${keyOf(root).replace(/\/$/, '')}/`)) return path;
					const rel = path.slice(root.replace(/[\\/]$/, '').length + 1).replace(/\\/g, '/');
					return includeFolder ? `${folderName(root)}/${rel}` : rel;
				},
				getWorkspaceFolder: (uri: unknown) => {
					const folder = workspaceFolder();
					return folder && keyOf(pathOf(uri)).startsWith(keyOf(folder.uri.fsPath)) ? folder : undefined;
				},
				async findFiles(include: unknown, exclude?: unknown, max?: number) {
					const pattern = typeof include === 'string' ? { pattern: include } : { pattern: (include as RelativePattern).pattern, base: (include as RelativePattern).base };
					const excludePattern = typeof exclude === 'string' ? exclude : undefined;
					const paths = await call<string[]>('findFiles', pattern, excludePattern, max ?? 2000);
					return paths.map((p) => Uri.file(p));
				},
				createFileSystemWatcher(pattern: unknown, ignoreCreate = false, ignoreChange = false, ignoreDelete = false) {
					const w = { pattern, create: new Emitter<Uri>(), change: new Emitter<Uri>(), delete: new Emitter<Uri>(), ignore: [ignoreCreate, ignoreChange, ignoreDelete] as [boolean, boolean, boolean] };
					watchers.add(w);
					return {
						ignoreCreateEvents: ignoreCreate,
						ignoreChangeEvents: ignoreChange,
						ignoreDeleteEvents: ignoreDelete,
						onDidCreate: w.create.event,
						onDidChange: w.change.event,
						onDidDelete: w.delete.event,
						dispose: () => watchers.delete(w)
					};
				},
				async applyEdit(edit: WorkspaceEdit) {
					const edits = editsOf(edit);
					if (!edits.length) return true;
					return call<boolean>('applyEdits', edits);
				},
				saveAll: () => call<boolean>('saveAll'),
				async save(uri: unknown) {
					await call('saveDocument', pathOf(uri));
					return uri;
				},
				onDidOpenTextDocument: events.openDocument.event,
				onDidCloseTextDocument: events.closeDocument.event,
				onDidChangeTextDocument: events.changeDocument.event,
				onDidSaveTextDocument: events.saveDocument.event,
				onWillSaveTextDocument: events.willSaveDocument.event,
				onDidChangeWorkspaceFolders: events.workspaceFolders.event,
				onDidCreateFiles: events.never.event,
				onDidDeleteFiles: events.never.event,
				onDidRenameFiles: events.never.event,
				onWillCreateFiles: events.never.event,
				onWillDeleteFiles: events.never.event,
				onWillRenameFiles: events.never.event,
				onDidOpenNotebookDocument: events.never.event,
				onDidCloseNotebookDocument: events.never.event,
				onDidChangeNotebookDocument: events.never.event,
				onDidSaveNotebookDocument: events.never.event,
				onDidGrantWorkspaceTrust: events.never.event,
				isTrusted: true,
				updateWorkspaceFolders: () => false
			},
			report
		);

		const languages = soft(
			'languages',
			{
				getLanguages: async () => call<string[]>('languages'),
				match: (selector: unknown, doc: HostDocument) => score(selector, doc),
				setTextDocumentLanguage: async (doc: HostDocument, languageId: string) => {
					doc.languageId = languageId;
					return doc;
				},
				createDiagnosticCollection: (name?: string) => createDiagnosticCollection(id, name),
				getDiagnostics,
				onDidChangeDiagnostics: events.diagnostics.event,
				registerDefinitionProvider: (s: unknown, p: unknown) => registerProvider(id, 'definition', s, p),
				registerDeclarationProvider: (s: unknown, p: unknown) => registerProvider(id, 'declaration', s, p),
				registerTypeDefinitionProvider: (s: unknown, p: unknown) => registerProvider(id, 'typeDefinition', s, p),
				registerImplementationProvider: (s: unknown, p: unknown) => registerProvider(id, 'implementation', s, p),
				registerReferenceProvider: (s: unknown, p: unknown) => registerProvider(id, 'references', s, p),
				registerHoverProvider: (s: unknown, p: unknown) => registerProvider(id, 'hover', s, p),
				registerDocumentHighlightProvider: (s: unknown, p: unknown) => registerProvider(id, 'documentHighlights', s, p),
				registerCompletionItemProvider: (s: unknown, p: unknown, ...triggers: string[]) => registerProvider(id, 'completion', s, p, triggers.filter((t) => typeof t === 'string')),
				registerDocumentSymbolProvider: (s: unknown, p: unknown) => registerProvider(id, 'documentSymbols', s, p),
				registerWorkspaceSymbolProvider: (p: unknown) => registerProvider(id, 'workspaceSymbols', '*', p),
				registerRenameProvider: (s: unknown, p: unknown) => registerProvider(id, 'rename', s, p),
				registerDocumentFormattingEditProvider: (s: unknown, p: unknown) => registerProvider(id, 'formatting', s, p),
				registerSignatureHelpProvider: (s: unknown, p: unknown, ...rest: unknown[]) => {
					const meta = rest[0] as { triggerCharacters?: string[] } | string | undefined;
					const triggers = typeof meta === 'object' && meta ? (meta.triggerCharacters ?? []) : (rest.filter((t) => typeof t === 'string') as string[]);
					return registerSignature(s, p, triggers);
				}
			},
			report
		);
		const registerSignature = (s: unknown, p: unknown, triggers: string[]) => {
			const registration: Registration = { feature: 'signatureHelp', selector: s, provider: p as Registration['provider'], extension: id, triggers };
			registrations.push(registration);
			return new Disposable(() => {
				const at = registrations.indexOf(registration);
				if (at >= 0) registrations.splice(at, 1);
			});
		};

		const commandsApi = soft(
			'commands',
			{
				registerCommand(command: string, run: (...args: unknown[]) => unknown, thisArg?: unknown) {
					commands.set(command, { run: thisArg ? run.bind(thisArg) : run, owner: id });
					return new Disposable(() => commands.delete(command));
				},
				registerTextEditorCommand(command: string, run: (...args: unknown[]) => unknown, thisArg?: unknown) {
					commands.set(command, {
						run: (...args: unknown[]) => {
							const editor = activeEditor;
							if (!editor) return undefined;
							const edits: EditData[] = [];
							const path = editor.document.fileName;
							const builder = {
								replace: (w: Range | Position, t: string) => edits.push({ path, range: Range.isRange(w) ? rangeData(w) : rangeData(new Range(w, w)), newText: t }),
								insert: (w: Position, t: string) => edits.push({ path, range: rangeData(new Range(w, w)), newText: t }),
								delete: (w: Range) => edits.push({ path, range: rangeData(w), newText: '' }),
								setEndOfLine: () => undefined
							};
							const result = (thisArg ? run.bind(thisArg) : run)(editor, builder, ...args);
							return Promise.resolve(result).then(() => (edits.length ? call('applyEdits', edits) : undefined));
						},
						owner: id
					});
					return new Disposable(() => commands.delete(command));
				},
				executeCommand: (command: string, ...args: unknown[]) => executeCommand(command, args),
				getCommands: async () => [...commands.keys()]
			},
			report
		);

		const envApi = soft(
			'env',
			{
				appName: 'CreaCore',
				appRoot: '',
				appHost: 'desktop',
				uriScheme: 'creacore',
				language: 'en',
				machineId: 'creacore-machine',
				sessionId: `creacore-${Date.now()}`,
				remoteName: undefined,
				uiKind: env.kind === 'node' ? 1 : 2,
				shell: '',
				logLevel: 3,
				isNewAppInstall: false,
				isTelemetryEnabled: false,
				onDidChangeTelemetryEnabled: events.never.event,
				onDidChangeLogLevel: events.never.event,
				onDidChangeShell: events.never.event,
				clipboard: { readText: () => call<string>('clipboard.read'), writeText: (t: string) => call('clipboard.write', String(t)) },
				openExternal: async (uri: unknown) => {
					await call('openExternal', String(uri));
					return true;
				},
				asExternalUri: async (uri: unknown) => uri,
				createTelemetryLogger: () => ({ logUsage: () => undefined, logError: () => undefined, dispose: () => undefined, onDidChangeEnableStates: events.never.event, isUsageEnabled: false, isErrorsEnabled: false })
			},
			report
		);

		const extensionUri = Uri.file(message.extensionPath);
		const storageFolder = (kind: string) => (state.storageRoot ? env.join(state.storageRoot, id, kind) : env.join(message.extensionPath, '.storage', kind));
		const memento = (scope: string) => {
			const key = `${id}:${scope}`;
			let values: Record<string, unknown> = {};
			try {
				values = JSON.parse(storage.get(key) ?? '{}') as Record<string, unknown>;
			} catch {
				values = {};
			}
			return {
				get: <T>(k: string, fallback?: T) => (k in values ? (values[k] as T) : fallback),
				update: async (k: string, v: unknown) => {
					if (v === undefined) delete values[k];
					else values[k] = toPlain(v);
					const json = JSON.stringify(values);
					storage.set(key, json);
					notify('memento', key, json);
				},
				keys: () => Object.keys(values),
				setKeysForSync: () => undefined
			};
		};
		const secrets = new Map<string, string>();
		const secretChange = new Emitter<{ key: string }>();
		const context = soft(
			'ExtensionContext',
			{
				subscriptions: [] as { dispose(): unknown }[],
				extensionUri,
				extensionPath: message.extensionPath,
				asAbsolutePath: (p: string) => env.join(message.extensionPath, p),
				globalState: memento('global'),
				workspaceState: memento('workspace'),
				secrets: {
					get: async (k: string) => secrets.get(k),
					store: async (k: string, v: string) => {
						secrets.set(k, v);
						secretChange.fire({ key: k });
					},
					delete: async (k: string) => {
						secrets.delete(k);
						secretChange.fire({ key: k });
					},
					onDidChange: secretChange.event
				},
				globalStorageUri: Uri.file(storageFolder('global')),
				globalStoragePath: storageFolder('global'),
				storageUri: Uri.file(storageFolder('workspace')),
				storagePath: storageFolder('workspace'),
				logUri: Uri.file(storageFolder('logs')),
				logPath: storageFolder('logs'),
				extensionMode: 1,
				get extension() {
					return extensionInfo(id);
				},
				environmentVariableCollection: standIn('environmentVariableCollection', report),
				languageModelAccessInformation: standIn('languageModelAccessInformation', report)
			},
			report
		);

		const api = soft(
			'vscode',
			{
				version: '1.95.0',
				window,
				workspace,
				languages,
				commands: commandsApi,
				env: envApi,
				extensions: soft(
					'extensions',
					{
						getExtension: (extId: string) => extensionInfo(extId),
						get all() {
							return [...extensions.keys()].map((x) => extensionInfo(x));
						},
						onDidChange: events.never.event
					},
					report
				),
				l10n: {
					t: (m: string | { message: string; args?: unknown[] }, ...args: unknown[]) => {
						const text = typeof m === 'string' ? m : m.message;
						const values = typeof m === 'object' && m.args ? m.args : args.length === 1 && args[0] && typeof args[0] === 'object' ? args[0] : args;
						return String(text).replace(/\{(\w+)\}/g, (_, k) => String((values as Record<string, unknown>)[k] ?? `{${k}}`));
					},
					bundle: undefined,
					uri: undefined
				},
				...classes,
				...enums
			},
			report
		);
		return { api, context, console: consoleShim };
	}

	async function executeCommand(command: string, args: unknown[]): Promise<unknown> {
		const local = commands.get(command);
		if (local) return local.run(...args);
		switch (command) {
			case 'setContext':
				return undefined;
			case 'vscode.open':
				return call('openFile', pathOf(args[0]));
			case 'editor.action.showReferences':
			case 'editor.action.peekLocations':
			case 'editor.action.goToLocations':
				return call('showLocations', pathOf(args[0]), args[1] ? [(args[1] as Position).line, (args[1] as Position).character] : undefined, locationsOf(args[2]));
			case 'vscode.executeDefinitionProvider':
			case 'vscode.executeReferenceProvider':
			case 'vscode.executeImplementationProvider':
			case 'vscode.executeTypeDefinitionProvider': {
				const feature = command.replace('vscode.execute', '').replace('Provider', '');
				const name = feature.charAt(0).toLowerCase() + feature.slice(1);
				const doc = documentOf(args[0]);
				const position = args[1] as Position;
				if (!doc || !position) return [];
				const [f, method] = FEATURE_METHOD[name === 'reference' ? 'references' : name]!;
				const token = new CancellationTokenSource().token;
				const extra = f === 'references' ? [{ includeDeclaration: true }] : [];
				const results = await Promise.all(registrations.filter((r) => r.feature === f && score(r.selector, doc) > 0).map((r) => attempt(r, method, doc, position, ...extra, token)));
				return results.flatMap((r) => (r ? (Array.isArray(r) ? r : [r]) : []));
			}
			case 'vscode.executeHoverProvider': {
				const doc = documentOf(args[0]);
				if (!doc) return [];
				const token = new CancellationTokenSource().token;
				const results = await Promise.all(registrations.filter((r) => r.feature === 'hover' && score(r.selector, doc) > 0).map((r) => attempt(r, 'provideHover', doc, args[1], token)));
				return results.filter(Boolean);
			}
			case 'vscode.executeDocumentSymbolProvider': {
				const doc = documentOf(args[0]);
				if (!doc) return [];
				for (const r of registrations.filter((x) => x.feature === 'documentSymbols' && score(x.selector, doc) > 0)) {
					const result = await attempt<unknown[]>(r, 'provideDocumentSymbols', doc, new CancellationTokenSource().token);
					if (result?.length) return result;
				}
				return [];
			}
		}
		return call('executeCommand', command, args);
	}

	// ---- loading and activation --------------------------------------------------------------

	function load(message: LoadMessage) {
		Object.assign(defaults, message.defaults);
		for (const [key, value] of Object.entries(message.mementos)) storage.set(key, value);
		const { api, context, console: consoleShim } = createApi(message);
		const loaded: Loaded = { message, context: context as Loaded['context'] };
		extensions.set(message.id, loaded);
		try {
			loaded.module = env.load(message, api as object, consoleShim);
		} catch (error) {
			loaded.error = error instanceof Error ? error.message : String(error);
			post({ type: 'log', id: message.id, level: 'error', message: `Loading failed: ${errorText(error)}` });
		}
	}

	async function activate(id: string) {
		const ext = extensions.get(id);
		if (!ext) throw new Error(`${id} is not loaded`);
		if (ext.error) throw new Error(ext.error);
		ext.activated ??= Promise.resolve()
			.then(() => ext.module?.activate?.(ext.context))
			.then((exports) => {
				ext.exports = exports;
			});
		await ext.activated;
	}

	async function deactivateAll() {
		for (const ext of extensions.values()) {
			try {
				await ext.module?.deactivate?.();
			} catch {
				// Shutting down anyway.
			}
			for (const d of ext.context.subscriptions ?? []) {
				try {
					d?.dispose?.();
				} catch {
					// Keep disposing the rest.
				}
			}
		}
	}

	// ---- messages from the app ------------------------------------------------------------------

	async function answer(requestId: number, job: () => unknown) {
		try {
			post({ type: 'result', requestId, value: toPlain(await job()) });
		} catch (error) {
			post({ type: 'result', requestId, error: error instanceof Error ? error.message : String(error) });
		}
	}

	async function receive(message: ToHost): Promise<void> {
		switch (message.type) {
			case 'init':
				state = message.state;
				break;
			case 'state': {
				const before = state;
				state = { ...state, ...message.state };
				if (message.state.settings) {
					const changed = [...new Set([...Object.keys(before.settings), ...Object.keys(state.settings)])].filter((k) => JSON.stringify(before.settings[k]) !== JSON.stringify(state.settings[k]));
					if (changed.length) events.configuration.fire({ affectsConfiguration: (s: string) => changed.some((k) => k === s || k.startsWith(`${s}.`) || s.startsWith(`${k}.`)) });
				}
				if (message.state.colorScheme && message.state.colorScheme !== before.colorScheme) events.colorTheme.fire({ kind: state.colorScheme === 'light' ? 1 : 2 });
				if ('workspaceFolder' in message.state && message.state.workspaceFolder !== before.workspaceFolder) {
					const added = state.workspaceFolder ? [workspaceFolder()] : [];
					const removed = before.workspaceFolder ? [{ uri: Uri.file(before.workspaceFolder), name: folderName(before.workspaceFolder), index: 0 }] : [];
					events.workspaceFolders.fire({ added, removed });
				}
				break;
			}
			case 'docOpen': {
				const key = keyOf(message.doc.path);
				const existing = documents.get(key);
				if (existing) {
					existing.text = message.doc.text;
					existing.version = message.doc.version;
					existing.isDirty = message.doc.dirty;
					break;
				}
				const doc = new HostDocument(message.doc);
				documents.set(key, doc);
				events.openDocument.fire(doc);
				events.tabs.fire({ opened: [], closed: [], changed: [] });
				break;
			}
			case 'docChange': {
				const doc = documentOf(message.path);
				if (!doc) break;
				const contentChanges = applyChanges(doc, message.changes);
				doc.version = message.version;
				doc.isDirty = message.dirty;
				if (contentChanges.length) events.changeDocument.fire({ document: doc, contentChanges, reason: undefined });
				break;
			}
			case 'docSave': {
				const doc = documentOf(message.path);
				if (!doc) break;
				doc.isDirty = false;
				events.saveDocument.fire(doc);
				fileEvent('change', doc.fileName);
				break;
			}
			case 'docClose': {
				const key = keyOf(message.path);
				const doc = documents.get(key);
				if (!doc) break;
				documents.delete(key);
				editors.delete(key);
				doc.isClosed = true;
				if (activeEditor?.document === doc) setEditor(null);
				events.closeDocument.fire(doc);
				events.tabs.fire({ opened: [], closed: [], changed: [] });
				break;
			}
			case 'editor':
				setEditor(message.editor);
				break;
			case 'fileEvent':
				fileEvent(message.kind, message.path);
				break;
			case 'load':
				load(message);
				break;
			case 'activate':
				await answer(message.requestId, () => activate(message.id));
				break;
			case 'command':
				await answer(message.requestId, () => {
					const command = commands.get(message.command);
					if (!command) throw new Error(`The command "${message.command}" is not available`);
					return command.run(...message.args);
				});
				break;
			case 'provide':
				await answer(message.requestId, () => provide(message));
				break;
			case 'result': {
				const waiting = pending.get(message.requestId);
				pending.delete(message.requestId);
				if (message.error) waiting?.reject(new Error(message.error));
				else waiting?.resolve(message.value);
				break;
			}
		}
	}

	return { receive, deactivateAll, toPlain };
}

/** Snippet syntax as plain text: placeholders keep their default text. */
export function plainSnippet(snippet: string): string {
	let out = snippet;
	for (let i = 0; i < 5; i++) out = out.replace(/\$\{(\d+|\w+):([^{}]*)\}/g, '$2');
	return out
		.replace(/\$\{\d+\|([^,|]*)[^}]*\|\}/g, '$1')
		.replace(/\$\{\w+\}|\$\d+|\$[A-Z_]+/g, '')
		.replace(/\\([$}\\])/g, '$1');
}

function safeJson(value: unknown): string {
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
}

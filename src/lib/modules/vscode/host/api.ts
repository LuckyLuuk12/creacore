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
import { colorToken } from './colors';
import { createUi } from './ui';
import type {
	CodeActionData,
	CodeLensData,
	ColorData,
	CompletionData,
	DecorationItem,
	DecorationStyle,
	DiagnosticData,
	DocumentData,
	DocumentLinkData,
	EditData,
	EditorData,
	Feature,
	FromHost,
	HoverData,
	HostState,
	InlayHintData,
	LoadMessage,
	LocationData,
	ProvideRequest,
	RangeData,
	SemanticTokensData,
	SignatureData,
	SymbolData,
	TextChange,
	ToHost
} from './protocol';
import { createGit } from './git';
import {
	CancellationTokenSource,
	classes,
	CodeActionKind,
	Color,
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
	ThemeColor,
	Uri,
	WorkspaceEdit
} from './types';
import { createTasks, taskClasses, type RunProcess } from './tasks';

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
	/** Starts programs, where the host may (Node.js). */
	run?: RunProcess;
	windows?: boolean;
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

/** VS Code gives a Buffer for a file, and extensions call `toString()` on it for the text. */
function asBuffer(bytes: Uint8Array): Uint8Array {
	return Object.defineProperty(bytes, 'toString', { value: () => new TextDecoder().decode(bytes) });
}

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

	/** Files from the app's menus arrive as `{ $uri: path }`. */
	const reviveUris = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.map(reviveUris);
		const path = (value as { $uri?: unknown } | null)?.$uri;
		return typeof path === 'string' ? Uri.file(path) : value;
	};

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
		/** Not a file: made by an extension, or read through one of its content providers. */
		readonly virtual: boolean;
		readonly isUntitled: boolean;
		readonly encoding = 'utf8';
		readonly notebook = undefined;
		languageId: string;
		version: number;
		isDirty: boolean;
		isClosed = false;
		eol: number;
		#text = '';
		#starts: number[] | undefined;

		constructor(data: DocumentData, uri?: Uri) {
			this.uri = uri ?? Uri.file(data.path);
			this.virtual = !!uri;
			this.isUntitled = uri?.scheme === 'untitled';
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
			if (this.virtual) return Promise.resolve(false);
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
			// Its text is a copy: the tab the user sees is theirs.
			if (this.document.virtual) return false;
			return call<boolean>('applyEdits', edits);
		}
		async insertSnippet(snippet: SnippetString | string, where?: Position | Range | readonly (Position | Range)[]) {
			const body = typeof snippet === 'string' ? snippet : snippet.value;
			// One place in the visible editor: with tab stops.
			if (activeEditor === this && !Array.isArray(where) && this.selections.length === 1) {
				const at = where === undefined ? this.selection : (where as Position | Range);
				return call<boolean>('insertSnippet', this.document.fileName, body, Range.isRange(at) ? rangeData(at) : rangeData(new Range(at, at)));
			}
			const text = plainSnippet(body);
			const targets = where === undefined ? this.selections : Array.isArray(where) ? where : [where];
			const path = this.document.fileName;
			const edits = (targets as (Position | Range)[]).map((t) => ({ path, range: Range.isRange(t) ? rangeData(t) : rangeData(new Range(t, t)), newText: text }));
			return call<boolean>('applyEdits', edits);
		}
		setDecorations(type: { key?: string }, items: readonly (Range | { range: Range; hoverMessage?: unknown; renderOptions?: Record<string, unknown> })[]) {
			if (!type?.key) return;
			const ranges = (items ?? []).map((item): RangeData | DecorationItem => {
				if (Range.isRange(item)) return rangeData(item);
				const range = rangeData(item.range);
				const hover = [item.hoverMessage ?? []].flat().map(markdownOf).filter(Boolean).join('\n\n---\n\n');
				if (!item.renderOptions && !hover) return range;
				return { range, style: item.renderOptions ? decorationStyle(item.renderOptions) : undefined, hover: hover || undefined };
			});
			post({ type: 'decorations', path: this.document.fileName, key: type.key, ranges });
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

	/**
	 * Links that run commands, in text its extension trusts: `command:` becomes a
	 * scheme only this session knows, the one kind of link the app runs. Text from
	 * elsewhere (a package's description, a server's answer) cannot make one.
	 */
	function trustedLinks(text: string, trusted: unknown): string {
		const scheme = state.commandScheme;
		if (!trusted || !scheme) return text;
		const only = (trusted as { enabledCommands?: readonly string[] }).enabledCommands;
		return text.replace(/(\]\(\s*<?|\bhref\s*=\s*["']?|\]:\s*<?|<)command:([\w.:/-]+)/gi, (all, before: string, command: string) => (only && !only.includes(command) ? all : `${before}${scheme}:${command}`));
	}

	function markdownOf(value: unknown): string | undefined {
		if (value === undefined || value === null) return undefined;
		if (typeof value === 'string') return value;
		if (value instanceof MarkdownString) return trustedLinks(value.value, value.isTrusted);
		const v = value as { value?: string; language?: string };
		if (typeof v.language === 'string' && typeof v.value === 'string') return `\`\`\`${v.language}\n${v.value}\n\`\`\``;
		if (typeof v.value === 'string') return trustedLinks(v.value, (value as { isTrusted?: unknown }).isTrusted);
		return undefined;
	}

	/** The path of a file, or the whole address of text an extension makes (a class in a library). */
	const addressOf = (uri: unknown) => (uri instanceof Uri && uri.scheme !== 'file' && contentProviders.has(uri.scheme) ? uri.toString() : pathOf(uri));

	function locationsOf(result: unknown): LocationData[] {
		const list = result ? (Array.isArray(result) ? result : [result]) : [];
		const out: LocationData[] = [];
		for (const item of list) {
			const link = item as { targetUri?: Uri; targetRange?: Range; targetSelectionRange?: Range; uri?: Uri; range?: Range };
			if (link?.targetUri) out.push({ path: addressOf(link.targetUri), range: rangeData(link.targetSelectionRange ?? link.targetRange!) });
			else if (link?.uri && link.range) out.push({ path: addressOf(link.uri), range: rangeData(link.range) });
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
		legend?: { tokenTypes: string[]; tokenModifiers: string[] };
	}
	const registrations: Registration[] = [];

	function registerProvider(extension: string, feature: string, selector: unknown, provider: unknown, triggers?: string[]) {
		const registration: Registration = { feature, selector, provider: provider as Registration['provider'], extension, triggers };
		registrations.push(registration);
		if (triggers?.length) postTriggers();
		// What is drawn in the text is asked again when a provider appears, changes or goes.
		const drawn = DRAWN[feature];
		const refresh = () => drawn && post({ type: 'refresh', feature: drawn });
		const changes = drawn ? CHANGE_EVENTS.map((name) => (provider as Record<string, ((l: () => void) => { dispose?(): unknown }) | undefined>)?.[name]?.(refresh)) : [];
		refresh();
		return new Disposable(() => {
			for (const c of changes) c?.dispose?.();
			refresh();
			const at = registrations.indexOf(registration);
			if (at >= 0) registrations.splice(at, 1);
			if (triggers?.length) postTriggers();
		});
	}

	const DRAWN: Record<string, Feature | undefined> = { codeLenses: 'codeLenses', inlayHints: 'inlayHints', documentLinks: 'documentLinks', semanticTokens: 'semanticTokens', foldingRanges: 'foldingRanges', colors: 'colors' };
	const CHANGE_EVENTS = ['onDidChangeFoldingRanges', 'onDidChangeCodeLenses', 'onDidChangeInlayHints', 'onDidChangeSemanticTokens'];

	/** Commands with their original arguments; the app refers to them by number. */
	const stored = new Map<number, { group: string; command: string; args: unknown[] }>();
	let storedCount = 0;

	function forgetStored(group: string) {
		for (const [n, s] of stored) if (s.group === group) stored.delete(n);
	}

	function store(group: string, value: unknown): number | undefined {
		const c = value as { command?: string; arguments?: unknown[] } | undefined;
		if (!c?.command) return undefined;
		stored.set(++storedCount, { group, command: c.command, args: c.arguments ?? [] });
		return storedCount;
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
	let lastActions: { registration: Registration; action: unknown }[] = [];
	let lastColors: { registration: Registration; range: Range }[] = [];
	let lastLinks: { registration: Registration; link: unknown }[] = [];
	/** Requests being answered, so the app can say it no longer needs one. */
	const running = new Map<number, CancellationTokenSource>();

	async function provide(request: ProvideRequest, source = new CancellationTokenSource()): Promise<unknown> {
		const doc = request.path ? documentOf(request.path) : undefined;
		if (request.path && !doc && request.feature !== 'workspaceSymbols') return null;
		const position = request.position ? new Position(request.position[0], request.position[1]) : undefined;
		const token = source.token;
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
				// A newer request keeps its list: numbers in answers refer to the last one.
				if (token.isCancellationRequested) return null;
				lastCompletion = [];
				forgetStored('completion');
				const items: CompletionData[] = [];
				let incomplete = false;
				for (const { r, result } of results) {
					if (!result) continue;
					const list = Array.isArray(result) ? result : ((result as CompletionList).items ?? []);
					if (!Array.isArray(result) && (result as CompletionList).isIncomplete) incomplete = true;
					for (const item of list.slice(0, 3000)) {
						const data = completionData(item, lastCompletion.length);
						if (!data) continue;
						data.command = store('completion', (item as { command?: unknown }).command);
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
				// Many formatters only format a part: the whole text is one too.
				for (const r of matching('rangeFormatting')) {
					const edits = await attempt<TextEdit[]>(r, 'provideDocumentRangeFormattingEdits', doc, new Range(new Position(0, 0), doc!.positionAt(doc!.text.length)), options, token);
					if (edits) return edits.map((e) => ({ path: doc!.fileName, range: rangeData(e.range), newText: e.newText }));
				}
				return null;
			}
			case 'codeActions': {
				const asked = request.argument as { range: RangeData; only?: string } | undefined;
				if (!asked || !doc) return [];
				const range = new Selection(...asked.range);
				const only = asked.only ? new CodeActionKind(asked.only) : undefined;
				const problems = getDiagnostics(doc.uri).filter((d) => !!(d as { range?: Range }).range?.intersection(range)) as unknown[];
				const context = { diagnostics: problems, only, triggerKind: 1 };
				const results = await Promise.all(matching('codeActions').map(async (r) => ({ r, list: await attempt<unknown[]>(r, 'provideCodeActions', doc, range, context, token) })));
				if (token.isCancellationRequested) return null;
				lastActions = [];
				const out: CodeActionData[] = [];
				for (const { r, list } of results)
					for (const action of list ?? []) {
						const a = action as { title?: string; kind?: CodeActionKind; isPreferred?: boolean; disabled?: { reason: string } } | null;
						if (!a?.title || (only && !(a.kind && only.contains(a.kind)))) continue;
						out.push({ title: a.title, kind: a.kind?.value, preferred: a.isPreferred || undefined, disabled: a.disabled?.reason, index: lastActions.length });
						lastActions.push({ registration: r, action });
					}
				return out;
			}
			case 'applyCodeAction': {
				const entry = lastActions[Number(request.argument)];
				if (!entry) return false;
				let action = entry.action as { edit?: WorkspaceEdit; command?: string | { command?: string; arguments?: unknown[] }; arguments?: unknown[] };
				// Some providers work out the edit only for the one that was chosen.
				if (!action.edit && typeof action.command !== 'string') action = ((await attempt(entry.registration, 'resolveCodeAction', action, token)) as typeof action | undefined) ?? action;
				if (action.edit) await applyWorkspaceEdit(action.edit);
				const command = typeof action.command === 'string' ? (action as { command: string; arguments?: unknown[] }) : action.command;
				if (command?.command) await executeCommand(command.command, command.arguments ?? []);
				return true;
			}
			case 'codeLenses': {
				const group = `lens:${keyOf(request.path!)}`;
				const lists = await Promise.all(matching('codeLenses').map(async (r) => {
					const lenses = ((await attempt<{ range: Range; command?: { title?: string; tooltip?: string } }[]>(r, 'provideCodeLenses', doc, token)) ?? []).slice(0, 300);
					return Promise.all(lenses.map(async (lens) => (lens.command || token.isCancellationRequested ? lens : ((await attempt<typeof lens>(r, 'resolveCodeLens', lens, token)) ?? lens))));
				}));
				if (token.isCancellationRequested) return null;
				forgetStored(group);
				return lists.flat().filter((l) => l?.command?.title).map((l): CodeLensData => ({ range: rangeData(l.range), title: l.command!.title!, tooltip: l.command!.tooltip, command: store(group, l.command) }));
			}
			case 'inlayHints': {
				const asked = request.argument as RangeData;
				const lists = await Promise.all(matching('inlayHints').map((r) => attempt<{ position: Position; label: string | { value: string }[]; kind?: number; paddingLeft?: boolean; paddingRight?: boolean; tooltip?: unknown }[]>(r, 'provideInlayHints', doc, new Range(...asked), token)));
				if (token.isCancellationRequested) return null;
				return lists.flatMap((l) => l ?? []).slice(0, 5000).map((h): InlayHintData => ({ position: [h.position.line, h.position.character], label: typeof h.label === 'string' ? h.label : h.label.map((p) => p.value).join(''), kind: h.kind, before: h.paddingLeft, after: h.paddingRight, tooltip: markdownOf(h.tooltip) }));
			}
			case 'documentLinks': {
				const lists = await Promise.all(matching('documentLinks').map(async (r) => ({ r, links: await attempt<{ range: Range; target?: Uri; tooltip?: string }[]>(r, 'provideDocumentLinks', doc, token) })));
				if (token.isCancellationRequested) return null;
				lastLinks = lists.flatMap(({ r, links }) => (links ?? []).map((link) => ({ registration: r, link })));
				return lastLinks.slice(0, 2000).map(({ link }, index): DocumentLinkData => {
					const l = link as { range: Range; target?: Uri; tooltip?: string };
					return { range: rangeData(l.range), target: l.target?.toString(), tooltip: l.tooltip, index };
				});
			}
			case 'openDocumentLink': {
				const entry = lastLinks[Number(request.argument)];
				if (!entry) return false;
				const link = entry.link as { target?: Uri };
				const target = link.target ?? ((await attempt<{ target?: Uri }>(entry.registration, 'resolveDocumentLink', link, token)) ?? link).target;
				if (!target) return false;
				if (target.scheme === 'command') await executeCommand(target.path, target.query ? [JSON.parse(target.query)].flat() : []);
				else if (target.scheme === 'file') await call('openFile', target.fsPath);
				else await call('openExternal', target.toString());
				return true;
			}
			case 'foldingRanges': {
				const lists = await Promise.all(matching('foldingRanges').map((r) => attempt<{ start: number; end: number }[]>(r, 'provideFoldingRanges', doc, {}, token)));
				if (token.isCancellationRequested) return null;
				return lists.flatMap((l) => l ?? []).slice(0, 5000).map((f): [number, number] => [f.start, f.end]);
			}
			case 'colors': {
				const lists = await Promise.all(matching('colors').map(async (r) => ({ r, found: await attempt<{ range: Range; color: Color }[]>(r, 'provideDocumentColors', doc, token) })));
				if (token.isCancellationRequested) return null;
				const all = lists.flatMap(({ r, found }) => (found ?? []).map((c) => ({ registration: r, ...c }))).slice(0, 2000);
				lastColors = all;
				return all.map(({ range, color }, index): ColorData => ({ range: rangeData(range), color: [color.red, color.green, color.blue, color.alpha], index }));
			}
			case 'colorEdits': {
				const asked = request.argument as { index: number; color: [number, number, number, number] } | undefined;
				const entry = asked && lastColors[asked.index];
				if (!entry || !doc) return null;
				const shown = await attempt<{ label: string; textEdit?: TextEdit; additionalTextEdits?: TextEdit[] }[]>(entry.registration, 'provideColorPresentations', new Color(...asked.color), { document: doc, range: entry.range }, token);
				const first = shown?.[0];
				if (!first) return null;
				return [first.textEdit ?? new TextEdit(entry.range, first.label), ...(first.additionalTextEdits ?? [])].map((e): EditData => ({ path: doc.fileName, range: rangeData(e.range), newText: e.newText }));
			}
			case 'selectionRanges': {
				const asked = request.argument as RangeData;
				for (const r of matching('selectionRanges')) {
					type Step = { range: Range; parent?: Step };
					let step = (await attempt<Step[]>(r, 'provideSelectionRanges', doc, [new Position(asked[2], asked[3])], token))?.[0] as Step | undefined;
					const out: RangeData[] = [];
					for (; step && out.length < 200; step = step.parent) out.push(rangeData(step.range));
					if (out.length) return out;
				}
				return null;
			}
			case 'semanticTokens': {
				for (const r of matching('semanticTokens')) {
					const tokens = await attempt<{ data?: Uint32Array }>(r, 'provideDocumentSemanticTokens', doc, token);
					if (token.isCancellationRequested) return null;
					if (!tokens?.data?.length) continue;
					const data: number[] = [];
					let line = 0;
					let character = 0;
					for (let i = 0; i + 4 < tokens.data.length && data.length < 250_000; i += 5) {
						const down = tokens.data[i]!;
						line += down;
						character = down ? tokens.data[i + 1]! : character + tokens.data[i + 1]!;
						data.push(line, character, tokens.data[i + 2]!, tokens.data[i + 3]!, tokens.data[i + 4]!);
					}
					return { types: r.legend?.tokenTypes ?? [], modifiers: r.legend?.tokenModifiers ?? [], data } satisfies SemanticTokensData;
				}
				return null;
			}
			case 'willSave': {
				// Extensions may hold up a save to clean up the text first.
				const waiting: Promise<unknown>[] = [];
				events.willSaveDocument.fire({ document: doc, reason: 1, waitUntil: (job: Promise<unknown>) => waiting.push(Promise.resolve(job)) });
				const edits = (await Promise.all(waiting.map((w) => w.catch(() => undefined)))).flatMap((r) => (Array.isArray(r) ? r : [])).filter((e): e is TextEdit => TextEdit.isTextEdit(e));
				if (edits.length && !token.isCancellationRequested) await call('applyEdits', edits.map((e) => ({ path: doc!.fileName, range: rangeData(e.range), newText: e.newText })));
				return true;
			}
			case 'runStored': {
				const entry = stored.get(Number(request.argument));
				return entry ? executeCommand(entry.command, entry.args) : undefined;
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
			// A theme color: the one its extension declares, else the nearest design token.
			else if (value instanceof ThemeColor || (value && typeof value === 'object' && 'id' in value)) {
				const color = themeColor(String((value as { id: unknown }).id));
				if (color) css[prop] = color;
			}
		}
		return css;
	}

	function themeColor(id: string, depth = 0): string | undefined {
		const own = state.colors?.[id]?.[state.colorScheme];
		// A default may name another color instead of giving one.
		if (own) return /^#|^rgb|^hsl/i.test(own) ? own : depth < 5 ? themeColor(own, depth + 1) : undefined;
		const token = colorToken(id);
		return token ? `var(${token})` : undefined;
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
		return settingsUnder(`${full}.`);
	}

	/** All settings that start with `prefix`, as nested objects. */
	function settingsUnder(prefix: string): Record<string, unknown> | undefined {
		const keys = [...new Set([...Object.keys(defaults), ...Object.keys(state.settings)])].filter((k) => k.startsWith(prefix));
		if (!keys.length) return undefined;
		const out: Record<string, unknown> = {};
		// Short names first: where "a" has a value of its own, "a.b" has no place in it.
		for (const k of keys.sort((a, b) => a.length - b.length)) {
			const parts = k.slice(prefix.length).split('.');
			let target: Record<string, unknown> | undefined = out;
			for (const p of parts.slice(0, -1)) {
				const inner: unknown = Object.hasOwn(target, p) ? target[p] : (target[p] = {});
				target = inner && typeof inner === 'object' && !Array.isArray(inner) ? (inner as Record<string, unknown>) : undefined;
				if (!target) break;
			}
			if (target) target[parts.at(-1)!] = structuredCopy(k in state.settings ? state.settings[k] : defaults[k]);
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
		// The values are there as properties too, which some extensions copy as a
		// whole. They are filled in when something else than a method is read.
		let filled = false;
		const fill = (target: Record<string | symbol, unknown>) => {
			if (filled) return target;
			filled = true;
			const values = section ? readSetting(section) : settingsUnder('');
			if (values && typeof values === 'object' && !Array.isArray(values)) for (const [k, v] of Object.entries(structuredCopy(values))) if (!(k in methods)) target[k] = v;
			return target;
		};
		return new Proxy<Record<string | symbol, unknown>>({ ...methods }, {
			get(target, prop) {
				if (typeof prop === 'symbol') return undefined;
				if (prop in target || prop in fill(target)) return target[prop];
				return structuredCopy(readSetting(prefix + prop));
			},
			has: (target, prop) => prop in fill(target) || (typeof prop === 'string' && readSetting(prefix + prop) !== undefined),
			ownKeys: (target) => Reflect.ownKeys(fill(target)),
			getOwnPropertyDescriptor: (target, prop) => Reflect.getOwnPropertyDescriptor(fill(target), prop)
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

	// ---- views, webviews and terminals ----------------------------------------------------------

	const ui = createUi({
		call,
		notify,
		markdownOf,
		pathOf,
		runCommand: (command, args) => executeCommand(command, args),
		log: (extension, text) => post({ type: 'log', id: extension, level: 'info', message: text }),
		webviewBase: () => state.webviewBase ?? '',
		workspaceFolder: () => state.workspaceFolder,
		terminals: env.kind === 'node',
		textDocument: (path) => documentOf(path),
		async backupPlace(extension) {
			if (!state.storageRoot) return undefined;
			const folder = env.join(state.storageRoot, extension, 'backups');
			await files.createDirectory(folder);
			return env.join(folder, crypto.randomUUID());
		}
	});

	const tasks = createTasks({
		run: env.run,
		windows: !!env.windows,
		folder: () => state.workspaceFolder,
		pathOf,
		createTerminal: ({ keep, ...options }) => ui.createTerminal('tasks', options, undefined, keep),
		log: (text) => post({ type: 'log', id: 'tasks', level: 'warn', message: text })
	});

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
		readFile: async (path) => asBuffer(new Uint8Array(await call<number[]>('fs.readFile', path))),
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

	const git = createGit({
		repositories: () => state.repositories ?? undefined,
		call: (method, ...args) => call(method, ...args),
		pathOf,
		soft: (name, impl) => soft(name, impl, (api) => post({ type: 'log', id: 'vscode.git', level: 'info', message: `${api} is not supported` }))
	});

	/** The bar has room for one passing message, of any extension: a new one takes its place. */
	let statusMessage = 0;
	const showStatusMessage = (text: string) => notify('statusBar', { id: 'message', visible: !!text, text, left: true, priority: 0 });

	function extensionInfo(id: string) {
		if (id.toLowerCase() === 'vscode.git') return git.extension();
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
				const options = rest[0] as { modal?: boolean; detail?: string } | undefined;
				const modal = options && typeof options === 'object' && options.modal ? { detail: options.detail } : undefined;
				const chosen = await call<number | undefined>('message', level, String(text), titles, modal);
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
					if (options.canPickMany) {
						const picked = await call<number[] | undefined>('quickPickMany', list.map((i) => (typeof i === 'string' ? { label: i } : { label: i.label, description: i.description ?? i.detail, picked: !!(i as { picked?: boolean }).picked })), options.placeHolder ?? options.title);
						return picked ? picked.map((n) => list[n]) : undefined;
					}
					const shown = list.map((i) => (typeof i === 'string' ? { label: i } : { label: i.label, description: i.description ?? i.detail }));
					const index = await call<number | undefined>('quickPick', shown, options.placeHolder ?? options.title);
					if (index === undefined || index === null) return undefined;
					return list[index];
				},
				async showInputBox(options: { prompt?: string; value?: string; placeHolder?: string; password?: boolean; title?: string; validateInput?: (value: string) => unknown } = {}) {
					let { value } = options;
					let problem: string | undefined;
					// The extension checks the value here: a wrong one is asked again with its message.
					for (;;) {
						value = await call<string | undefined>('inputBox', { prompt: options.prompt, value, placeHolder: options.placeHolder, password: options.password, title: options.title, problem });
						if (value === undefined || value === null) return undefined;
						const checked = await options.validateInput?.(value);
						const severity = (checked as { severity?: number } | undefined)?.severity ?? 3;
						problem = typeof checked === 'string' ? checked : severity === 3 ? (checked as { message?: string } | undefined)?.message : undefined;
						if (!problem) return value;
					}
				},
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
					let waiting = false;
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
					// Extensions set text, tooltip and command one after the other: that is one change.
					const sync = () => {
						if (waiting) return;
						waiting = true;
						queueMicrotask(() => {
							waiting = false;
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
						});
					};
					return new Proxy(item, {
						set(t, p, v) {
							t[p as string] = v;
							if (visible) sync();
							return true;
						}
					});
				},
				async withProgress(options: { title?: string; location?: unknown; cancellable?: boolean }, task: (p: unknown, token: unknown) => Promise<unknown>) {
					const progressId = `${id}.progress.${++statusCount}`;
					const source = new CancellationTokenSource();
					progressTokens.set(progressId, source);
					let message: string | undefined;
					let done: number | undefined;
					const show = () => notify('progress', progressId, { title: options.title ?? '', message, fraction: done === undefined ? undefined : Math.min(1, done / 100), popup: options.location === 15, cancellable: !!options.cancellable });
					if (options.title) show();
					try {
						return await task(
							{
								report(v: { message?: string; increment?: number }) {
									if (v?.message !== undefined) message = v.message;
									if (typeof v?.increment === 'number') done = (done ?? 0) + v.increment;
									if (options.title || message) show();
								}
							},
							source.token
						);
					} finally {
						progressTokens.delete(progressId);
						notify('progress', progressId, null);
					}
				},
				setStatusBarMessage(text: string, until?: number | Promise<unknown>) {
					const mine = ++statusMessage;
					showStatusMessage(String(text));
					const clear = () => {
						if (mine === statusMessage) showStatusMessage('');
					};
					if (typeof until === 'number') setTimeout(clear, until);
					else if (until) void Promise.resolve(until).then(clear, clear);
					return new Disposable(clear);
				},
				...ui.windowOf(id, message.extensionPath),
				async showTextDocument(target: unknown, options?: { selection?: Range }) {
					const shown = target instanceof HostDocument ? target : target instanceof Uri && target.scheme !== 'file' ? await virtualDocument(target) : undefined;
					if (shown?.virtual) {
						await call('openText', folderName(shown.fileName), shown.text, shown.languageId, shown.isUntitled ? undefined : shown.uri.toString());
						return editorFor(shown);
					}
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
				onDidChangeActiveTerminal: ui.terminalEvents.active.event,
				onDidOpenTerminal: ui.terminalEvents.open.event,
				onDidCloseTerminal: ui.terminalEvents.close.event,
				onDidChangeVisibleNotebookEditors: events.never.event,
				onDidChangeActiveNotebookEditor: events.never.event,
				onDidChangeNotebookEditorSelection: events.never.event,
				visibleNotebookEditors: [],
				activeNotebookEditor: undefined,
				get terminals() {
					return ui.terminals;
				},
				get activeTerminal() {
					return ui.activeTerminal;
				},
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
						const name = `Untitled-${++untitledCount}`;
						return new HostDocument({ path: name, languageId: o.language ?? 'plaintext', version: 1, text: String(o.content ?? '').replace(/\r\n/g, '\n'), dirty: false, eol: 'lf' }, Uri.from({ scheme: 'untitled', path: name }));
					}
					if (arg instanceof Uri && arg.scheme !== 'file') return virtualDocument(arg);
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
				applyEdit: (edit: WorkspaceEdit) => applyWorkspaceEdit(edit),
				registerTextDocumentContentProvider(scheme: string, provider: ContentProvider) {
					contentProviders.set(scheme, provider);
					return new Disposable(() => {
						if (contentProviders.get(scheme) === provider) contentProviders.delete(scheme);
					});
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
				registerDocumentRangeFormattingEditProvider: (s: unknown, p: unknown) => registerProvider(id, 'rangeFormatting', s, p),
				registerCodeActionsProvider: (s: unknown, p: unknown) => registerProvider(id, 'codeActions', s, p),
				registerCodeLensProvider: (s: unknown, p: unknown) => registerProvider(id, 'codeLenses', s, p),
				registerInlayHintsProvider: (s: unknown, p: unknown) => registerProvider(id, 'inlayHints', s, p),
				registerFoldingRangeProvider: (s: unknown, p: unknown) => registerProvider(id, 'foldingRanges', s, p),
				registerColorProvider: (s: unknown, p: unknown) => registerProvider(id, 'colors', s, p),
				registerSelectionRangeProvider: (s: unknown, p: unknown) => registerProvider(id, 'selectionRanges', s, p),
				registerDocumentLinkProvider: (s: unknown, p: unknown) => registerProvider(id, 'documentLinks', s, p),
				registerDocumentSemanticTokensProvider(s: unknown, p: unknown, legend: Registration['legend']) {
					const registration = registerProvider(id, 'semanticTokens', s, p);
					registrations.at(-1)!.legend = legend;
					return registration;
				},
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
				getCommands: async (internal?: boolean) => [...commands.keys(), ...(await call<string[]>('commandIds'))].filter((c) => !internal || !c.startsWith('_'))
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
				version: '1.114.0',
				window,
				workspace,
				languages,
				commands: commandsApi,
				tasks: soft('tasks', tasks.api, report),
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
				...taskClasses,
				...enums
			},
			report
		);
		return { api, context, console: consoleShim };
	}

	// ---- documents that are not files, and edits that also move files ---------------------------

	type ContentProvider = { provideTextDocumentContent(uri: Uri, token: unknown): unknown };
	const contentProviders = new Map<string, ContentProvider>();
	const progressTokens = new Map<string, CancellationTokenSource>();
	let untitledCount = 0;

	/** Text an extension makes for an address of its own scheme. */
	async function virtualDocument(uri: Uri): Promise<HostDocument> {
		const provider = contentProviders.get(uri.scheme);
		if (!provider && uri.scheme !== 'untitled') throw new Error(`Nothing can open "${uri.scheme}:" addresses`);
		const text = provider ? await provider.provideTextDocumentContent(uri, new CancellationTokenSource().token) : '';
		if (typeof text !== 'string') throw new Error(`${uri.toString()} could not be read`);
		return new HostDocument({ path: uri.path, languageId: await call<string>('languageOf', uri.path), version: 1, text: text.replace(/\r\n/g, '\n'), dirty: false, eol: 'lf' }, uri);
	}

	async function applyWorkspaceEdit(edit: WorkspaceEdit): Promise<boolean> {
		// New files first (edits fill them), then the text, then what moves or goes.
		const operations = edit?.fileOperations ?? [];
		for (const o of operations) {
			if (o.kind !== 'create') continue;
			const path = pathOf(o.to);
			const exists = await files.stat(path).then(() => true, () => false);
			if (exists && !o.overwrite) {
				if (o.ignoreIfExists) continue;
				return false;
			}
			await files.writeFile(path, o.contents ?? new Uint8Array());
		}
		const edits = editsOf(edit);
		const ok = edits.length ? await call<boolean>('applyEdits', edits) : true;
		for (const o of operations) {
			if (o.kind === 'rename') await files.rename(pathOf(o.from), pathOf(o.to), !!o.overwrite);
			else if (o.kind === 'delete') await files.delete(pathOf(o.from), !!o.recursive);
		}
		return ok;
	}

	async function executeCommand(command: string, args: unknown[]): Promise<unknown> {
		const local = commands.get(command);
		if (local) return local.run(...args);
		switch (command) {
			case 'setContext':
				notify('setContext', String(args[0]), args[1]);
				return undefined;
			case 'vscode.open': {
				const uri = args[0];
				if (/^https?:/i.test(String(uri))) return call('openExternal', String(uri));
				if (uri instanceof Uri && uri.scheme !== 'file' && contentProviders.has(uri.scheme)) {
					const doc = await virtualDocument(uri);
					return call('openText', folderName(doc.fileName), doc.text, doc.languageId, doc.isUntitled ? undefined : uri.toString());
				}
				return call('openFile', pathOf(args[0]));
			}
			case 'vscode.diff': {
				const [left, right] = await Promise.all([args[0], args[1]].map((uri) => textDocumentOf(uri).then((d) => d.text)));
				return call('openDiff', { title: String(args[2] ?? folderName(pathOf(args[1]))), path: pathOf(args[1]), left, right });
			}
			case 'editor.action.showReferences':
			case 'editor.action.peekLocations':
			case 'editor.action.goToLocations':
				return call('showLocations', pathOf(args[0]), args[1] ? [(args[1] as Position).line, (args[1] as Position).character] : undefined, locationsOf(args[2]));
			case 'vscode.executeDefinitionProvider':
			case 'vscode.executeDeclarationProvider':
			case 'vscode.executeReferenceProvider':
			case 'vscode.executeImplementationProvider':
			case 'vscode.executeTypeDefinitionProvider': {
				const feature = command.replace('vscode.execute', '').replace('Provider', '');
				const name = feature.charAt(0).toLowerCase() + feature.slice(1);
				const doc = await textDocumentOf(args[0]);
				const position = args[1] as Position;
				if (!position) return [];
				const [f, method] = FEATURE_METHOD[name === 'reference' ? 'references' : name]!;
				const token = new CancellationTokenSource().token;
				const extra = f === 'references' ? [{ includeDeclaration: true }] : [];
				const results = await Promise.all(registrations.filter((r) => r.feature === f && score(r.selector, doc) > 0).map((r) => attempt(r, method, doc, position, ...extra, token)));
				return results.flatMap((r) => (r ? (Array.isArray(r) ? r : [r]) : []));
			}
			case 'vscode.executeHoverProvider': {
				const doc = await textDocumentOf(args[0]);
				const token = new CancellationTokenSource().token;
				const results = await Promise.all(registrations.filter((r) => r.feature === 'hover' && score(r.selector, doc) > 0).map((r) => attempt(r, 'provideHover', doc, args[1], token)));
				return results.filter(Boolean);
			}
			case 'vscode.executeDocumentSymbolProvider': {
				const doc = await textDocumentOf(args[0]);
				for (const r of registrations.filter((x) => x.feature === 'documentSymbols' && score(x.selector, doc) > 0)) {
					const result = await attempt<unknown[]>(r, 'provideDocumentSymbols', doc, new CancellationTokenSource().token);
					if (result?.length) return result;
				}
				return [];
			}
		}
		const ask = PROVIDER_COMMANDS[command];
		if (ask) return askProviders(ask, args);
		return call('executeCommand', command, args);
	}

	/** An open file, or one read for the occasion. */
	async function textDocumentOf(target: unknown): Promise<HostDocument> {
		const open = documentOf(target);
		if (open) return open;
		if (target instanceof Uri && target.scheme !== 'file') return virtualDocument(target);
		return new HostDocument(await call<DocumentData>('readDocument', pathOf(target)));
	}

	interface ProviderCommand {
		feature: string;
		method: string;
		/** What the provider gets after the document; without it only the token. */
		args?: (given: unknown[], token: unknown) => unknown[];
		/** The first answer counts, instead of all of them together. */
		first?: boolean;
		/** Finishes one item, when the caller asks for that many. */
		resolve?: string;
		workspace?: boolean;
	}

	const formatOptions = (options: unknown) => ({ tabSize: 4, insertSpaces: true, ...((options as object | undefined) ?? {}) });
	/** `vscode.execute…Provider`: what extensions ask each other. Each answers as VS Code documents it. */
	const PROVIDER_COMMANDS: Record<string, ProviderCommand | undefined> = {
		'vscode.executeDocumentHighlights': { feature: 'documentHighlights', method: 'provideDocumentHighlights', args: ([at], token) => [at, token], first: true },
		'vscode.executeFormatDocumentProvider': { feature: 'formatting', method: 'provideDocumentFormattingEdits', args: ([options], token) => [formatOptions(options), token], first: true },
		'vscode.executeFormatRangeProvider': { feature: 'rangeFormatting', method: 'provideDocumentRangeFormattingEdits', args: ([range, options], token) => [range, formatOptions(options), token], first: true },
		'vscode.executeCodeActionProvider': { feature: 'codeActions', method: 'provideCodeActions', args: ([range, kind], token) => [range, { diagnostics: [], only: typeof kind === 'string' ? new CodeActionKind(kind) : undefined, triggerKind: 1 }, token], resolve: 'resolveCodeAction' },
		'vscode.executeCodeLensProvider': { feature: 'codeLenses', method: 'provideCodeLenses', resolve: 'resolveCodeLens' },
		'vscode.executeInlayHintProvider': { feature: 'inlayHints', method: 'provideInlayHints', args: ([range], token) => [range, token] },
		'vscode.executeLinkProvider': { feature: 'documentLinks', method: 'provideDocumentLinks' },
		'vscode.executeDocumentColorProvider': { feature: 'colors', method: 'provideDocumentColors' },
		'vscode.executeFoldingRangeProvider': { feature: 'foldingRanges', method: 'provideFoldingRanges', args: (_given, token) => [{}, token] },
		'vscode.executeSelectionRangeProvider': { feature: 'selectionRanges', method: 'provideSelectionRanges', args: ([positions], token) => [positions, token], first: true },
		'vscode.executeSignatureHelpProvider': { feature: 'signatureHelp', method: 'provideSignatureHelp', args: ([at, trigger], token) => [at, token, { triggerKind: trigger ? 2 : 1, triggerCharacter: trigger, isRetrigger: false }], first: true },
		'vscode.executeDocumentRenameProvider': { feature: 'rename', method: 'provideRenameEdits', args: ([at, name], token) => [at, name, token], first: true },
		'vscode.executeCompletionItemProvider': { feature: 'completion', method: 'provideCompletionItems', args: ([at, trigger], token) => [at, token, trigger ? { triggerKind: 1, triggerCharacter: trigger } : { triggerKind: 0 }] },
		'vscode.executeWorkspaceSymbolProvider': { feature: 'workspaceSymbols', method: 'provideWorkspaceSymbols', workspace: true }
	};

	async function askProviders(ask: ProviderCommand, args: unknown[]): Promise<unknown> {
		const { token } = new CancellationTokenSource();
		if (ask.workspace) {
			const found = await Promise.all(registrations.filter((r) => r.feature === ask.feature).map((r) => attempt<unknown[]>(r, ask.method, String(args[0] ?? ''), token)));
			return found.flatMap((f) => f ?? []);
		}
		const doc = await textDocumentOf(args[0]);
		const given = args.slice(1);
		const order = registrations.filter((r) => r.feature === ask.feature && score(r.selector, doc) > 0).sort((a, b) => score(b.selector, doc) - score(a.selector, doc));
		const rest = ask.args?.(given, token) ?? [token];
		if (ask.first) {
			for (const r of order) {
				const answer = await attempt(r, ask.method, doc, ...rest);
				if (answer) return answer;
			}
			return undefined;
		}
		const lists = await Promise.all(
			order.map(async (r) => {
				const answer = await attempt<unknown[] | { items?: unknown[] }>(r, ask.method, doc, ...rest);
				const items = Array.isArray(answer) ? answer : (answer?.items ?? []);
				const finish = Math.min(items.length, Number(given.at(-1)) || 0);
				if (!ask.resolve || !finish || !r.provider[ask.resolve]) return items;
				return Promise.all(items.map(async (item, i) => (i < finish ? ((await attempt(r, ask.resolve!, item, token)) ?? item) : item)));
			})
		);
		const all = lists.flat();
		return ask.feature === 'completion' ? new CompletionList(all as CompletionList['items'], false) : all;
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
				git.update();
				break;
			case 'state': {
				const before = state;
				state = { ...state, ...message.state };
				if ('repositories' in message.state) git.update();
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
					return command.run(...message.args.map(reviveUris));
				});
				break;
			case 'provide': {
				const source = new CancellationTokenSource();
				running.set(message.requestId, source);
				await answer(message.requestId, () => provide(message, source));
				running.delete(message.requestId);
				break;
			}
			case 'cancel':
				running.get(message.requestId)?.cancel();
				break;
			case 'ui':
				if (message.name === 'progress.cancel') progressTokens.get(String(message.args[0]))?.cancel();
				else ui.receive(message.name, message.args);
				break;
			case 'askUi':
				await answer(message.requestId, async () => {
					const [first] = message.args;
					if (message.name === 'tasks.list') return tasks.list();
					if (message.name === 'tasks.run') return tasks.start(Number(first));
					if (message.name === 'address.read') {
						const uri = Uri.parse(String(first));
						if (!contentProviders.has(uri.scheme)) return null;
						const doc = await virtualDocument(uri);
						return { title: folderName(doc.fileName), text: doc.text, languageId: doc.languageId };
					}
					return ui.answer(message.name, message.args);
				});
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

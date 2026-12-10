/// <reference lib="webworker" />
/**
 * Extension host: runs the web builds of VS Code extensions, isolated from
 * the app (a worker has no DOM and reaches the app only through messages).
 * Each extension gets its own `vscode` module. What CreaCore implements is
 * forwarded to the app; anything else is a harmless stand-in that records
 * the name, so an extension using an API we lack keeps running.
 */
import type { EditorSnapshot, FromWorker, HostState, ToWorker } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromWorker) => self.postMessage(message);

// ---- calls into the app ------------------------------------------------------------

let nextRequest = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
	const requestId = nextRequest++;
	return new Promise<T>((resolve, reject) => {
		pending.set(requestId, { resolve: resolve as (v: unknown) => void, reject });
		post({ type: 'call', requestId, method, args });
	});
}

// ---- state shared by all extensions --------------------------------------------------

let state: HostState = { settings: {} };
const commands = new Map<string, { run: (...args: unknown[]) => unknown; owner: string }>();
const defaults: Record<string, unknown> = {};

class Emitter<T> {
	#listeners = new Set<(e: T) => void>();
	event = (listener: (e: T) => void, thisArg?: unknown) => {
		const bound = thisArg ? listener.bind(thisArg) : listener;
		this.#listeners.add(bound);
		return { dispose: () => this.#listeners.delete(bound) };
	};
	fire(e: T) {
		for (const l of [...this.#listeners]) {
			try {
				l(e);
			} catch (error) {
				console.error(error);
			}
		}
	}
	dispose() {
		this.#listeners.clear();
	}
}

const onDidChangeActiveTextEditor = new Emitter<unknown>();
const onDidChangeConfiguration = new Emitter<{ affectsConfiguration(section: string): boolean }>();

// ---- plain classes of the API ------------------------------------------------------------

class Disposable {
	static from(...items: { dispose(): unknown }[]) {
		return new Disposable(() => items.forEach((i) => i?.dispose?.()));
	}
	constructor(private readonly fn: () => unknown = () => undefined) {}
	dispose() {
		this.fn();
	}
}

class Position {
	constructor(
		readonly line: number,
		readonly character: number
	) {}
	translate(lineDelta = 0, characterDelta = 0) {
		return new Position(this.line + lineDelta, this.character + characterDelta);
	}
	with(line = this.line, character = this.character) {
		return new Position(line, character);
	}
	isBefore(o: Position) {
		return this.line < o.line || (this.line === o.line && this.character < o.character);
	}
	isEqual(o: Position) {
		return this.line === o.line && this.character === o.character;
	}
}

class Range {
	readonly start: Position;
	readonly end: Position;
	constructor(a: Position | number, b: Position | number, c?: number, d?: number) {
		this.start = typeof a === 'number' ? new Position(a, b as number) : a;
		this.end = typeof a === 'number' ? new Position(c!, d!) : (b as Position);
	}
	get isEmpty() {
		return this.start.isEqual(this.end);
	}
	get isSingleLine() {
		return this.start.line === this.end.line;
	}
	contains(p: Position | Range): boolean {
		const inside = (x: Position) => !x.isBefore(this.start) && !this.end.isBefore(x);
		return p instanceof Range ? inside(p.start) && inside(p.end) : inside(p);
	}
	with(start = this.start, end = this.end) {
		return new Range(start, end);
	}
}

class Selection extends Range {
	readonly anchor: Position;
	readonly active: Position;
	constructor(anchor: Position, active: Position) {
		const reversed = active.isBefore(anchor);
		super(reversed ? active : anchor, reversed ? anchor : active);
		this.anchor = anchor;
		this.active = active;
	}
	get isReversed() {
		return this.active.isBefore(this.anchor);
	}
}

class Uri {
	private constructor(
		readonly scheme: string,
		readonly authority: string,
		readonly path: string,
		readonly query = '',
		readonly fragment = ''
	) {}
	static file(path: string) {
		const p = path.replace(/\\/g, '/');
		return new Uri('file', '', p.startsWith('/') ? p : `/${p}`);
	}
	static parse(value: string) {
		const m = /^([a-z][\w+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(value);
		return m ? new Uri(m[1]!, m[2] ?? '', decodeURIComponent(m[3] ?? ''), m[4] ?? '', m[5] ?? '') : Uri.file(value);
	}
	static joinPath(base: Uri, ...parts: string[]) {
		return base.with({ path: [base.path.replace(/\/$/, ''), ...parts.map((p) => p.replace(/^\/|\/$/g, ''))].join('/') });
	}
	static from(c: { scheme: string; authority?: string; path?: string; query?: string; fragment?: string }) {
		return new Uri(c.scheme, c.authority ?? '', c.path ?? '', c.query ?? '', c.fragment ?? '');
	}
	/** A Windows path ("C:\\x") or a POSIX one, as the app uses. */
	get fsPath() {
		return /^\/[a-z]:/i.test(this.path) ? this.path.slice(1).replace(/\//g, '\\') : this.path;
	}
	with(c: { scheme?: string; authority?: string; path?: string; query?: string; fragment?: string }) {
		return new Uri(c.scheme ?? this.scheme, c.authority ?? this.authority, c.path ?? this.path, c.query ?? this.query, c.fragment ?? this.fragment);
	}
	toString() {
		return `${this.scheme}://${this.authority}${encodeURI(this.path)}${this.query ? `?${this.query}` : ''}${this.fragment ? `#${this.fragment}` : ''}`;
	}
	toJSON() {
		return { scheme: this.scheme, authority: this.authority, path: this.path, query: this.query, fragment: this.fragment, fsPath: this.fsPath };
	}
}

const uriOf = (path: string) => Uri.file(/^[a-z]:/i.test(path) ? `/${path}` : path);
const pathOf = (uri: unknown): string => (uri instanceof Uri ? uri.fsPath : typeof uri === 'string' ? uri : String((uri as { fsPath?: string })?.fsPath ?? ''));

class TreeItem {
	constructor(
		public label: unknown,
		public collapsibleState = 0
	) {}
}

class ThemeIcon {
	static File = new ThemeIcon('file');
	static Folder = new ThemeIcon('folder');
	constructor(
		readonly id: string,
		readonly color?: unknown
	) {}
}

class ThemeColor {
	constructor(readonly id: string) {}
}

class MarkdownString {
	constructor(
		public value = '',
		public supportThemeIcons = false
	) {}
	appendText(t: string) {
		this.value += t;
		return this;
	}
	appendMarkdown(t: string) {
		this.value += t;
		return this;
	}
	appendCodeblock(code: string, lang = '') {
		this.value += `\n\`\`\`${lang}\n${code}\n\`\`\`\n`;
		return this;
	}
}

class CancellationTokenSource {
	#emitter = new Emitter<void>();
	token = { isCancellationRequested: false, onCancellationRequested: this.#emitter.event };
	cancel() {
		this.token.isCancellationRequested = true;
		this.#emitter.fire();
	}
	dispose() {
		this.#emitter.dispose();
	}
}

const enums = {
	StatusBarAlignment: { Left: 1, Right: 2 },
	ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 },
	ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
	TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
	DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
	FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
	ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
	ExtensionMode: { Production: 1, Development: 2, Test: 3 },
	EndOfLine: { LF: 1, CRLF: 2 },
	UIKind: { Desktop: 1, Web: 2 },
	ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 }
};

// ---- the soft stand-in for what is not implemented -----------------------------------

/**
 * A value for any missing part of the API: callable, constructible, with
 * any property. Calls return a disposable (most `register*`/`on*` calls
 * expect one); `then` is absent so awaiting it does not hang.
 */
function standIn(name: string, report: (api: string) => void): unknown {
	const target = function () {} as unknown as object;
	return new Proxy(target, {
		get(_t, prop) {
			if (prop === 'then') return undefined;
			if (prop === 'dispose') return () => undefined;
			if (prop === Symbol.toPrimitive) return () => '';
			if (prop === Symbol.iterator) return function* () {};
			if (typeof prop === 'symbol') return undefined;
			return standIn(`${name}.${prop}`, report);
		},
		apply() {
			report(name);
			return { dispose() {} };
		},
		construct() {
			report(`new ${name}`);
			return { dispose() {} };
		}
	});
}

/** Wraps a namespace so unknown members become stand-ins. */
function soft<T extends object>(name: string, impl: T, report: (api: string) => void): T {
	return new Proxy(impl, {
		get(t, prop, receiver) {
			if (prop in t || typeof prop === 'symbol') return Reflect.get(t, prop, receiver);
			return standIn(`${name}.${String(prop)}`, report);
		}
	});
}

// ---- documents -------------------------------------------------------------------------

function textDocument(snapshot: EditorSnapshot) {
	const lines = snapshot.text.split(/\r?\n/);
	const offsetAt = (p: Position) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
	return {
		uri: uriOf(snapshot.path),
		fileName: snapshot.path,
		languageId: snapshot.languageId,
		version: 1,
		isDirty: snapshot.dirty,
		isUntitled: false,
		isClosed: false,
		eol: snapshot.text.includes('\r\n') ? 2 : 1,
		lineCount: lines.length,
		getText(range?: Range) {
			if (!range) return snapshot.text.replace(/\r\n/g, '\n');
			return snapshot.text.replace(/\r\n/g, '\n').slice(offsetAt(range.start), offsetAt(range.end));
		},
		lineAt(n: number | Position) {
			const line = typeof n === 'number' ? n : n.line;
			const text = lines[line] ?? '';
			return { lineNumber: line, text, range: new Range(line, 0, line, text.length), isEmptyOrWhitespace: !text.trim(), firstNonWhitespaceCharacterIndex: text.length - text.trimStart().length };
		},
		offsetAt,
		positionAt(offset: number) {
			let rest = offset;
			for (let i = 0; i < lines.length; i++) {
				if (rest <= lines[i]!.length) return new Position(i, rest);
				rest -= lines[i]!.length + 1;
			}
			return new Position(lines.length - 1, lines.at(-1)!.length);
		},
		save: () => call<boolean>('saveActive')
	};
}

function activeEditor(report: (api: string) => void) {
	const snapshot = state.editor;
	if (!snapshot) return undefined;
	const document = textDocument(snapshot);
	const selections = (snapshot.selections?.length ? snapshot.selections : [[0, 0, 0, 0] as const]).map(
		([al, ac, hl, hc]) => new Selection(new Position(al, ac), new Position(hl, hc))
	);
	const selection = selections[0]!;
	return soft(
		'window.activeTextEditor',
		{
			document,
			selection,
			selections,
			visibleRanges: [],
			options: {},
			viewColumn: 1,
			async edit(callback: (builder: unknown) => void) {
				// Edits apply to the whole text at once, from the end, as VS Code does.
				const edits: { from: number; to: number; text: string }[] = [];
				const at = (p: Position | Range) => (p instanceof Range ? [document.offsetAt(p.start), document.offsetAt(p.end)] : [document.offsetAt(p), document.offsetAt(p)]);
				callback({
					replace: (where: Position | Range, text: string) => {
						const [from, to] = at(where);
						edits.push({ from: from!, to: to!, text: String(text) });
					},
					insert: (where: Position, text: string) => edits.push({ from: document.offsetAt(where), to: document.offsetAt(where), text: String(text) }),
					delete: (where: Range) => {
						const [from, to] = at(where);
						edits.push({ from: from!, to: to!, text: '' });
					},
					setEndOfLine: () => report('TextEditorEdit.setEndOfLine')
				});
				if (!edits.length) return true;
				let text = document.getText();
				for (const e of [...edits].sort((a, b) => b.from - a.from)) text = text.slice(0, e.from) + e.text + text.slice(e.to);
				const applied = await call<boolean>('applyEdits', snapshot.path, edits.map((e) => ({ from: e.from, to: e.to, insert: e.text })), text);
				if (applied) state.editor = { ...snapshot, text, dirty: true };
				return applied;
			},
			insertSnippet: async () => {
				report('TextEditor.insertSnippet');
				return false;
			},
			setDecorations: () => report('TextEditor.setDecorations'),
			revealRange: () => undefined
		},
		report
	);
}

// ---- configuration ---------------------------------------------------------------------

function configuration(section?: string) {
	const prefix = section ? `${section}.` : '';
	const read = (key: string) => {
		const full = prefix + key;
		if (full in state.settings) return state.settings[full];
		if (full in defaults) return defaults[full];
		// Nested objects: "a.b" read as part of "a".
		const nested = Object.keys(defaults).filter((k) => k.startsWith(`${full}.`));
		if (nested.length) return Object.fromEntries(nested.map((k) => [k.slice(full.length + 1), state.settings[k] ?? defaults[k]]));
		return undefined;
	};
	return {
		get<T>(key: string, fallback?: T): T | undefined {
			const v = read(key);
			return (v === undefined ? fallback : v) as T | undefined;
		},
		has: (key: string) => read(key) !== undefined,
		inspect: (key: string) => ({ key: prefix + key, defaultValue: defaults[prefix + key], globalValue: state.settings[prefix + key] }),
		update: (key: string, value: unknown) => call('updateSetting', prefix + key, value)
	};
}

// ---- the vscode module of one extension -----------------------------------------------

function createApi(id: string, extensionPath: string, manifest: Record<string, unknown>) {
	const reported = new Set<string>();
	const report = (api: string) => {
		if (reported.has(api)) return;
		reported.add(api);
		post({ type: 'unsupported', id, api });
	};
	const log = (level: 'info' | 'warn' | 'error', message: string) => post({ type: 'log', id, level, message });

	const message = (level: 'info' | 'warning' | 'error') =>
		async (text: string, ...rest: unknown[]) => {
			const items = rest.filter((r) => typeof r === 'string' || (r && typeof r === 'object' && 'title' in (r as object)));
			const titles = items.map((i) => (typeof i === 'string' ? i : String((i as { title: unknown }).title)));
			const chosen = await call<number | undefined>('message', level, String(text), titles);
			return chosen === undefined || chosen < 0 ? undefined : items[chosen];
		};

	const window = soft(
		'window',
		{
			showInformationMessage: message('info'),
			showWarningMessage: message('warning'),
			showErrorMessage: message('error'),
			async showQuickPick(items: unknown, options: { placeHolder?: string; canPickMany?: boolean } = {}) {
				const list = (await items) as (string | { label: string; description?: string; detail?: string })[];
				if (options.canPickMany) report('window.showQuickPick(canPickMany)');
				const shown = list.map((i) => (typeof i === 'string' ? { label: i } : { label: i.label, description: i.description ?? i.detail }));
				const index = await call<number | undefined>('quickPick', shown, options.placeHolder);
				if (index === undefined) return undefined;
				return options.canPickMany ? [list[index]] : list[index];
			},
			showInputBox: (options: { prompt?: string; value?: string; placeHolder?: string; password?: boolean; title?: string } = {}) => call<string | undefined>('inputBox', options),
			createOutputChannel(name: string) {
				const channel = {
					name,
					append: (t: string) => call('output', name, String(t)),
					appendLine: (t: string) => call('output', name, String(t)),
					replace: (t: string) => call('output', name, String(t)),
					clear: () => undefined,
					show: () => call('showOutput'),
					hide: () => undefined,
					dispose: () => undefined,
					trace: (t: string) => call('output', name, String(t)),
					debug: (t: string) => call('output', name, String(t)),
					info: (t: string) => call('output', name, String(t)),
					warn: (t: string) => call('output', name, String(t)),
					error: (t: string) => call('output', name, String(t)),
					logLevel: 2,
					onDidChangeLogLevel: new Emitter<number>().event
				};
				return soft('OutputChannel', channel, report);
			},
			createStatusBarItem(a?: unknown, b?: unknown, c?: unknown) {
				const itemId = typeof a === 'string' ? a : `${id}.${nextRequest++}`;
				const alignment = (typeof a === 'string' ? b : a) ?? 1;
				const priority = (typeof a === 'string' ? c : b) ?? 0;
				let visible = false;
				const item = {
					id: itemId,
					alignment,
					priority,
					text: '',
					tooltip: undefined as unknown,
					command: undefined as unknown,
					name: undefined as string | undefined,
					color: undefined,
					backgroundColor: undefined,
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
					call('statusBar', {
						id: itemId,
						visible,
						text: item.text,
						tooltip: typeof item.tooltip === 'string' ? item.tooltip : (item.tooltip as { value?: string })?.value,
						command: typeof item.command === 'string' ? item.command : (item.command as { command?: string })?.command,
						left: alignment !== 2,
						priority: Number(priority) || 0
					});
				return new Proxy(item, {
					set(t, p, v) {
						(t as Record<string | symbol, unknown>)[p] = v;
						if (visible) sync();
						return true;
					}
				});
			},
			async withProgress(options: { title?: string }, task: (p: unknown, token: unknown) => Promise<unknown>) {
				return task({ report: () => undefined }, new CancellationTokenSource().token);
			},
			showTextDocument: async (doc: unknown) => {
				const path = pathOf((doc as { uri?: unknown })?.uri ?? doc);
				await call('openFile', path);
				return activeEditor(report);
			},
			get activeTextEditor() {
				return activeEditor(report);
			},
			get visibleTextEditors() {
				const editor = activeEditor(report);
				return editor ? [editor] : [];
			},
			onDidChangeActiveTextEditor: onDidChangeActiveTextEditor.event,
			setStatusBarMessage(text: string) {
				void call('output', manifest.displayName ?? id, String(text));
				return { dispose() {} };
			},
			get activeColorTheme() {
				return { kind: 2 };
			},
			state: { focused: true, active: true }
		},
		report
	);

	const fs = soft(
		'workspace.fs',
		{
			readFile: async (uri: unknown) => new Uint8Array(await call<number[]>('fs.readFile', pathOf(uri))),
			writeFile: (uri: unknown, content: Uint8Array) => call('fs.writeFile', pathOf(uri), Array.from(content)),
			stat: (uri: unknown) => call('fs.stat', pathOf(uri)),
			readDirectory: (uri: unknown) => call('fs.readDirectory', pathOf(uri)),
			createDirectory: (uri: unknown) => call('fs.createDirectory', pathOf(uri)),
			delete: (uri: unknown) => call('fs.delete', pathOf(uri))
		},
		report
	);

	const workspace = soft(
		'workspace',
		{
			fs,
			getConfiguration: (section?: string) => configuration(section),
			onDidChangeConfiguration: onDidChangeConfiguration.event,
			get workspaceFolders() {
				return state.workspaceFolder ? [{ uri: uriOf(state.workspaceFolder), name: state.workspaceFolder.split(/[\\/]/).pop(), index: 0 }] : undefined;
			},
			get rootPath() {
				return state.workspaceFolder;
			},
			get name() {
				return state.workspaceFolder?.split(/[\\/]/).pop();
			},
			get textDocuments() {
				return state.editor ? [textDocument(state.editor)] : [];
			},
			async openTextDocument(arg: unknown) {
				const path = pathOf(arg);
				const opened = await call<EditorSnapshot>('readDocument', path);
				return textDocument(opened);
			},
			asRelativePath(arg: unknown) {
				const path = pathOf(arg);
				const root = state.workspaceFolder;
				return root && path.startsWith(root) ? path.slice(root.length + 1).replace(/\\/g, '/') : path;
			},
			getWorkspaceFolder: () => (state.workspaceFolder ? { uri: uriOf(state.workspaceFolder), name: state.workspaceFolder.split(/[\\/]/).pop(), index: 0 } : undefined),
			isTrusted: true
		},
		report
	);

	const commandsApi = soft(
		'commands',
		{
			registerCommand(command: string, run: (...args: unknown[]) => unknown, thisArg?: unknown) {
				commands.set(command, { run: thisArg ? run.bind(thisArg) : run, owner: id });
				return { dispose: () => commands.delete(command) };
			},
			registerTextEditorCommand(command: string, run: (...args: unknown[]) => unknown, thisArg?: unknown) {
				commands.set(command, { run: (...args: unknown[]) => (thisArg ? run.bind(thisArg) : run)(activeEditor(report), undefined, ...args), owner: id });
				return { dispose: () => commands.delete(command) };
			},
			async executeCommand(command: string, ...args: unknown[]) {
				const local = commands.get(command);
				if (local) return local.run(...args);
				if (command === 'setContext') return undefined;
				return call('executeCommand', command, args);
			},
			getCommands: async () => [...commands.keys()]
		},
		report
	);

	const env = soft(
		'env',
		{
			appName: 'CreaCore',
			appRoot: '',
			appHost: 'desktop',
			uriScheme: 'creacore',
			language: 'en',
			machineId: 'creacore',
			sessionId: `creacore-${Date.now()}`,
			uiKind: 2,
			shell: '',
			isTelemetryEnabled: false,
			onDidChangeTelemetryEnabled: new Emitter<boolean>().event,
			clipboard: { readText: () => call<string>('clipboard.read'), writeText: (t: string) => call('clipboard.write', String(t)) },
			openExternal: async (uri: unknown) => {
				await call('openExternal', String(uri));
				return true;
			},
			asExternalUri: async (uri: unknown) => uri
		},
		report
	);

	const extensionUri = Uri.file(extensionPath);
	const memento = (scope: string) => {
		const key = `${id}:${scope}`;
		const values: Record<string, unknown> = JSON.parse(storage.get(key) ?? '{}');
		return {
			get: <T>(k: string, fallback?: T) => (k in values ? (values[k] as T) : fallback),
			update: async (k: string, v: unknown) => {
				if (v === undefined) delete values[k];
				else values[k] = v;
				storage.set(key, JSON.stringify(values));
				await call('memento', key, JSON.stringify(values));
			},
			keys: () => Object.keys(values),
			setKeysForSync: () => undefined
		};
	};
	const context = soft(
		'ExtensionContext',
		{
			subscriptions: [] as { dispose(): unknown }[],
			extensionUri,
			extensionPath,
			asAbsolutePath: (p: string) => `${extensionPath}/${p}`,
			globalState: memento('global'),
			workspaceState: memento('workspace'),
			secrets: { get: async () => undefined, store: async () => report('secrets.store'), delete: async () => undefined, onDidChange: new Emitter<unknown>().event },
			globalStorageUri: Uri.joinPath(extensionUri, '.storage'),
			storageUri: undefined,
			logUri: Uri.joinPath(extensionUri, '.log'),
			extensionMode: 1,
			extension: { id, extensionUri, extensionPath, packageJSON: manifest, isActive: true, exports: undefined },
			environmentVariableCollection: standIn('environmentVariableCollection', report)
		},
		report
	);

	const api = soft(
		'vscode',
		{
			version: '1.95.0',
			window,
			workspace,
			commands: commandsApi,
			env,
			extensions: soft('extensions', { getExtension: () => undefined, all: [], onDidChange: new Emitter<void>().event }, report),
			languages: soft('languages', { getLanguages: async () => [], match: () => 0 }, report),
			Uri,
			Disposable,
			EventEmitter: Emitter,
			Position,
			Range,
			Selection,
			TreeItem,
			ThemeIcon,
			ThemeColor,
			MarkdownString,
			CancellationTokenSource,
			CancellationError: class CancellationError extends Error {},
			...enums,
			l10n: { t: (message: string | { message: string }, ...args: unknown[]) => String(typeof message === 'string' ? message : message.message).replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? '')) }
		},
		report
	);
	return { api, context, log };
}

// ---- loading extensions ------------------------------------------------------------------

/** Persisted mementos, mirrored here so `get` stays synchronous. */
const storage = new Map<string, string>();

interface Loaded {
	module: { activate?: (context: unknown) => unknown; deactivate?: () => unknown };
	context: unknown;
	activated?: Promise<unknown>;
}
const extensions = new Map<string, Loaded>();
const loadErrors = new Map<string, string>();

function resolveFrom(base: string, request: string): string {
	const parts = base.split('/').slice(0, -1);
	for (const p of request.split('/')) {
		if (!p || p === '.') continue;
		if (p === '..') parts.pop();
		else parts.push(p);
	}
	return parts.join('/');
}

function load(message: Extract<ToWorker, { type: 'load' }>) {
	Object.assign(defaults, message.defaults);
	const { api, context, log } = createApi(message.id, message.extensionPath, message.manifest as Record<string, unknown>);
	const cache = new Map<string, { exports: unknown }>();
	const processShim = { env: {}, platform: 'browser', browser: true, version: '', versions: {}, cwd: () => '/', nextTick: (fn: () => void) => queueMicrotask(fn) };
	const consoleShim = {
		log: (...a: unknown[]) => log('info', a.map(String).join(' ')),
		info: (...a: unknown[]) => log('info', a.map(String).join(' ')),
		debug: () => undefined,
		warn: (...a: unknown[]) => log('warn', a.map(String).join(' ')),
		error: (...a: unknown[]) => log('error', a.map(String).join(' '))
	};
	const requireFrom = (from: string) => (request: string): unknown => {
		if (request === 'vscode') return api;
		if (!request.startsWith('.') && !request.startsWith('/')) {
			// Node built-ins and packages are not here: a stand-in keeps loading going.
			post({ type: 'unsupported', id: message.id, api: `require("${request}")` });
			return standIn(`require("${request}")`, () => undefined);
		}
		const base = resolveFrom(from, request);
		const file = [base, `${base}.js`, `${base}/index.js`, `${base}.json`].find((f) => f in message.files);
		if (!file) throw new Error(`Cannot find module "${request}" from ${from}`);
		return run(file);
	};
	const run = (file: string): unknown => {
		const cached = cache.get(file);
		if (cached) return cached.exports;
		const module = { exports: {} as unknown };
		cache.set(file, module);
		const source = message.files[file]!;
		if (file.endsWith('.json')) {
			module.exports = JSON.parse(source);
			return module.exports;
		}
		const fn = new Function('module', 'exports', 'require', '__filename', '__dirname', 'process', 'global', 'console', `${source}\n//# sourceURL=${message.id}/${file}`);
		fn(module, module.exports, requireFrom(file), file, file.split('/').slice(0, -1).join('/'), processShim, self, consoleShim);
		return module.exports;
	};
	const module = run(message.main) as Loaded['module'];
	extensions.set(message.id, { module, context });
}

async function activate(id: string) {
	const ext = extensions.get(id);
	if (!ext) throw new Error(loadErrors.get(id) ?? `${id} is not loaded`);
	ext.activated ??= Promise.resolve(ext.module.activate?.(ext.context));
	return ext.activated.then(() => undefined);
}

// ---- messages from the app ------------------------------------------------------------

self.onmessage = async (event: MessageEvent<ToWorker>) => {
	const message = event.data;
	const answer = async (requestId: number, job: () => unknown) => {
		try {
			post({ type: 'result', requestId, value: structuredSafe(await job()) });
		} catch (error) {
			post({ type: 'result', requestId, error: error instanceof Error ? error.message : String(error) });
		}
	};
	switch (message.type) {
		case 'init':
			state = message.state;
			break;
		case 'state': {
			const before = state;
			state = { ...state, ...message.state };
			if ('editor' in message.state) onDidChangeActiveTextEditor.fire(state.editor ? {} : undefined);
			if (message.state.settings && message.state.settings !== before.settings) {
				const changed = new Set([...Object.keys(before.settings), ...Object.keys(state.settings)].filter((k) => before.settings[k] !== state.settings[k]));
				onDidChangeConfiguration.fire({ affectsConfiguration: (s: string) => [...changed].some((k) => k === s || k.startsWith(`${s}.`)) });
			}
			break;
		}
		case 'load':
			try {
				for (const [key, value] of Object.entries(message.mementos)) storage.set(key, value);
				loadErrors.delete(message.id);
				load(message);
			} catch (error) {
				loadErrors.set(message.id, error instanceof Error ? error.message : String(error));
				post({ type: 'log', id: message.id, level: 'error', message: `Loading failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}` });
			}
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
		case 'result': {
			const waiting = pending.get(message.requestId);
			pending.delete(message.requestId);
			if (message.error) waiting?.reject(new Error(message.error));
			else waiting?.resolve(message.value);
			break;
		}
	}
};

/** Values sent back must survive structured cloning; anything else is dropped. */
function structuredSafe(value: unknown): unknown {
	try {
		return structuredClone(value);
	} catch {
		return undefined;
	}
}

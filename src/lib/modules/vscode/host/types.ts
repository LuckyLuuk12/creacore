/**
 * The classes and enums of the `vscode` module. Language clients build
 * their results with these (`new vscode.Location(...)`), so they need to
 * be real, not stand-ins.
 */

export class Emitter<T> {
	#listeners = new Set<(e: T) => void>();
	event = (listener: (e: T) => void, thisArg?: unknown, disposables?: { dispose(): unknown }[]) => {
		const bound = thisArg ? listener.bind(thisArg) : listener;
		this.#listeners.add(bound);
		const disposable = { dispose: () => void this.#listeners.delete(bound) };
		disposables?.push(disposable);
		return disposable;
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

export class Disposable {
	static from(...items: ({ dispose(): unknown } | undefined)[]) {
		return new Disposable(() => items.forEach((i) => i?.dispose?.()));
	}
	#fn: (() => unknown) | undefined;
	constructor(fn: () => unknown = () => undefined) {
		this.#fn = fn;
	}
	dispose() {
		const fn = this.#fn;
		this.#fn = undefined;
		fn?.();
	}
}

export class Position {
	constructor(
		readonly line: number,
		readonly character: number
	) {}
	static isPosition(v: unknown): v is Position {
		return v instanceof Position || (!!v && typeof (v as Position).line === 'number' && typeof (v as Position).character === 'number');
	}
	compareTo(o: Position) {
		return this.line - o.line || this.character - o.character;
	}
	isBefore(o: Position) {
		return this.compareTo(o) < 0;
	}
	isBeforeOrEqual(o: Position) {
		return this.compareTo(o) <= 0;
	}
	isAfter(o: Position) {
		return this.compareTo(o) > 0;
	}
	isAfterOrEqual(o: Position) {
		return this.compareTo(o) >= 0;
	}
	isEqual(o: Position) {
		return this.compareTo(o) === 0;
	}
	translate(a?: number | { lineDelta?: number; characterDelta?: number }, b = 0) {
		const lineDelta = typeof a === 'object' ? (a.lineDelta ?? 0) : (a ?? 0);
		const characterDelta = typeof a === 'object' ? (a.characterDelta ?? 0) : b;
		return new Position(this.line + lineDelta, this.character + characterDelta);
	}
	with(a?: number | { line?: number; character?: number }, b?: number) {
		if (typeof a === 'object') return new Position(a.line ?? this.line, a.character ?? this.character);
		return new Position(a ?? this.line, b ?? this.character);
	}
}

export class Range {
	readonly start: Position;
	readonly end: Position;
	constructor(a: Position | number, b: Position | number, c?: number, d?: number) {
		let start = typeof a === 'number' ? new Position(a, b as number) : a;
		let end = typeof a === 'number' ? new Position(c!, d!) : (b as Position);
		if (end.isBefore(start)) [start, end] = [end, start];
		this.start = start;
		this.end = end;
	}
	static isRange(v: unknown): v is Range {
		return v instanceof Range || (!!v && Position.isPosition((v as Range).start) && Position.isPosition((v as Range).end));
	}
	get isEmpty() {
		return this.start.isEqual(this.end);
	}
	get isSingleLine() {
		return this.start.line === this.end.line;
	}
	contains(p: Position | Range): boolean {
		if (p instanceof Range || Range.isRange(p)) return this.contains(p.start) && this.contains(p.end);
		return p.isAfterOrEqual(this.start) && p.isBeforeOrEqual(this.end);
	}
	isEqual(o: Range) {
		return this.start.isEqual(o.start) && this.end.isEqual(o.end);
	}
	intersection(o: Range): Range | undefined {
		const start = this.start.isAfter(o.start) ? this.start : o.start;
		const end = this.end.isBefore(o.end) ? this.end : o.end;
		return start.isAfter(end) ? undefined : new Range(start, end);
	}
	union(o: Range): Range {
		return new Range(this.start.isBefore(o.start) ? this.start : o.start, this.end.isAfter(o.end) ? this.end : o.end);
	}
	with(a?: Position | { start?: Position; end?: Position }, b?: Position) {
		if (a && !(a instanceof Position) && !Position.isPosition(a)) return new Range(a.start ?? this.start, a.end ?? this.end);
		return new Range((a as Position) ?? this.start, b ?? this.end);
	}
}

export class Selection extends Range {
	readonly anchor: Position;
	readonly active: Position;
	constructor(a: Position | number, b: Position | number, c?: number, d?: number) {
		const anchor = typeof a === 'number' ? new Position(a, b as number) : a;
		const active = typeof a === 'number' ? new Position(c!, d!) : (b as Position);
		super(anchor, active);
		this.anchor = anchor;
		this.active = active;
	}
	static isSelection(v: unknown): v is Selection {
		return v instanceof Selection;
	}
	get isReversed() {
		return this.active.isBefore(this.anchor);
	}
}

/** Uris as VS Code writes them: `file:///c%3A/dir/file.ts`. */
export class Uri {
	private constructor(
		readonly scheme: string,
		readonly authority: string,
		readonly path: string,
		readonly query = '',
		readonly fragment = ''
	) {}
	static file(path: string) {
		let p = path.replace(/\\/g, '/');
		if (/^[a-z]:/i.test(p)) p = `/${p}`;
		if (p.startsWith('//')) {
			const end = p.indexOf('/', 2);
			return new Uri('file', p.slice(2, end < 0 ? undefined : end), end < 0 ? '/' : p.slice(end));
		}
		return new Uri('file', '', p.startsWith('/') ? p : `/${p}`);
	}
	static parse(value: string) {
		const m = /^([a-z][\w+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(value);
		if (!m) return Uri.file(value);
		const decode = (s: string) => {
			try {
				return decodeURIComponent(s);
			} catch {
				return s;
			}
		};
		return new Uri(m[1]!.toLowerCase(), decode(m[2] ?? ''), decode(m[3] ?? ''), m[4] ?? '', m[5] ?? '');
	}
	static joinPath(base: Uri, ...parts: string[]) {
		const segments = [base.path.replace(/\/$/, ''), ...parts.map((p) => p.replace(/\\/g, '/').replace(/^\/|\/$/g, ''))].join('/').split('/');
		const out: string[] = [];
		for (const s of segments) {
			if (s === '..') out.pop();
			else if (s !== '.') out.push(s);
		}
		return base.with({ path: out.join('/') || '/' });
	}
	static from(c: { scheme: string; authority?: string; path?: string; query?: string; fragment?: string }) {
		return new Uri(c.scheme, c.authority ?? '', c.path ?? '', c.query ?? '', c.fragment ?? '');
	}
	static isUri(v: unknown): v is Uri {
		return v instanceof Uri;
	}
	/** The path as the app writes it ("C:\\dir\\file.ts" on Windows). */
	get fsPath() {
		if (this.authority && this.scheme === 'file') return `\\\\${this.authority}${this.path.replace(/\//g, '\\')}`;
		const m = /^\/([a-z]):(.*)$/i.exec(this.path);
		return m ? `${m[1]!.toUpperCase()}:${(m[2] || '/').replace(/\//g, '\\')}` : this.path;
	}
	with(c: { scheme?: string; authority?: string; path?: string; query?: string; fragment?: string }) {
		return new Uri(c.scheme ?? this.scheme, c.authority ?? this.authority, c.path ?? this.path, c.query ?? this.query, c.fragment ?? this.fragment);
	}
	toString(skipEncoding = false) {
		const encode = (s: string) => (skipEncoding ? s : encodeURIComponent(s));
		let path = this.path;
		const drive = /^\/([a-z]):/i.exec(path);
		if (drive) path = `/${drive[1]!.toLowerCase()}${skipEncoding ? ':' : '%3A'}${path.slice(3).split('/').map(encode).join('/')}`;
		else path = path.split('/').map(encode).join('/');
		const authority = this.authority || this.scheme === 'file' ? `//${this.authority}` : '';
		return `${this.scheme}:${authority}${path}${this.query ? `?${this.query}` : ''}${this.fragment ? `#${this.fragment}` : ''}`;
	}
	toJSON() {
		return { $mid: 1, scheme: this.scheme, authority: this.authority, path: this.path, query: this.query, fragment: this.fragment, fsPath: this.fsPath, external: this.toString() };
	}
}

export class Location {
	readonly range: Range;
	constructor(
		readonly uri: Uri,
		rangeOrPosition: Range | Position
	) {
		this.range = rangeOrPosition instanceof Range || Range.isRange(rangeOrPosition) ? (rangeOrPosition as Range) : new Range(rangeOrPosition, rangeOrPosition);
	}
}

export class DiagnosticRelatedInformation {
	constructor(
		public location: Location,
		public message: string
	) {}
}

export class Diagnostic {
	source?: string;
	code?: string | number | { value: string | number; target: Uri };
	tags?: number[];
	relatedInformation?: DiagnosticRelatedInformation[];
	constructor(
		public range: Range,
		public message: string,
		public severity = 0
	) {}
}

export class MarkdownString {
	isTrusted?: boolean;
	supportHtml?: boolean;
	baseUri?: Uri;
	constructor(
		public value = '',
		public supportThemeIcons = false
	) {}
	appendText(t: string) {
		this.value += t.replace(/[\\`*_{}[\]()#+\-.!<>]/g, '\\$&');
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

export class Hover {
	contents: unknown[];
	constructor(
		contents: unknown,
		public range?: Range
	) {
		this.contents = Array.isArray(contents) ? contents : [contents];
	}
}

export class SnippetString {
	#tab = 1;
	constructor(public value = '') {}
	appendText(t: string) {
		this.value += t.replace(/[$}\\]/g, '\\$&');
		return this;
	}
	appendTabstop(n = this.#tab++) {
		this.value += `$${n}`;
		return this;
	}
	appendPlaceholder(v: string | ((s: SnippetString) => unknown), n = this.#tab++) {
		if (typeof v === 'function') {
			const inner = new SnippetString();
			v(inner);
			this.value += `\${${n}:${inner.value}}`;
		} else this.value += `\${${n}:${v.replace(/[$}\\]/g, '\\$&')}}`;
		return this;
	}
	appendChoice(values: string[], n = this.#tab++) {
		this.value += `\${${n}|${values.join(',')}|}`;
		return this;
	}
	appendVariable(name: string, fallback: string | ((s: SnippetString) => unknown)) {
		this.value += `\${${name}:${typeof fallback === 'string' ? fallback : ''}}`;
		return this;
	}
}

export class CompletionItem {
	kind?: number;
	detail?: string;
	documentation?: string | MarkdownString;
	sortText?: string;
	filterText?: string;
	preselect?: boolean;
	insertText?: string | SnippetString;
	range?: Range | { inserting: Range; replacing: Range };
	commitCharacters?: string[];
	keepWhitespace?: boolean;
	textEdit?: TextEdit;
	additionalTextEdits?: TextEdit[];
	command?: unknown;
	tags?: number[];
	constructor(
		public label: string | { label: string; detail?: string; description?: string },
		kind?: number
	) {
		this.kind = kind;
	}
}

export class CompletionList {
	constructor(
		public items: CompletionItem[] = [],
		public isIncomplete = false
	) {}
}

export class TextEdit {
	newEol?: number;
	constructor(
		public range: Range,
		public newText: string
	) {}
	static replace(range: Range, newText: string) {
		return new TextEdit(range, newText);
	}
	static insert(position: Position, newText: string) {
		return new TextEdit(new Range(position, position), newText);
	}
	static delete(range: Range) {
		return new TextEdit(range, '');
	}
	static setEndOfLine(eol: number) {
		const edit = new TextEdit(new Range(0, 0, 0, 0), '');
		edit.newEol = eol;
		return edit;
	}
	static isTextEdit(v: unknown): v is TextEdit {
		return v instanceof TextEdit || (!!v && Range.isRange((v as TextEdit).range) && typeof (v as TextEdit).newText === 'string');
	}
}

export class SnippetTextEdit {
	constructor(
		public range: Range,
		public snippet: SnippetString
	) {}
	static replace(range: Range, snippet: SnippetString) {
		return new SnippetTextEdit(range, snippet);
	}
	static insert(position: Position, snippet: SnippetString) {
		return new SnippetTextEdit(new Range(position, position), snippet);
	}
}

export interface FileOperation {
	kind: 'create' | 'rename' | 'delete';
	from?: Uri;
	to?: Uri;
	overwrite?: boolean;
	ignoreIfExists?: boolean;
	recursive?: boolean;
	contents?: Uint8Array;
}

export class WorkspaceEdit {
	#edits: [Uri, TextEdit[]][] = [];
	#files: FileOperation[] = [];
	#entry(uri: Uri) {
		let entry = this.#edits.find(([u]) => u.toString() === uri.toString());
		if (!entry) {
			entry = [uri, []];
			this.#edits.push(entry);
		}
		return entry[1];
	}
	get size() {
		return this.#edits.length;
	}
	replace(uri: Uri, range: Range, newText: string) {
		this.#entry(uri).push(new TextEdit(range, newText));
	}
	insert(uri: Uri, position: Position, newText: string) {
		this.#entry(uri).push(TextEdit.insert(position, newText));
	}
	delete(uri: Uri, range: Range) {
		this.#entry(uri).push(TextEdit.delete(range));
	}
	set(uri: Uri, edits: (TextEdit | SnippetTextEdit | [TextEdit, unknown])[] | undefined) {
		const list = this.#entry(uri);
		list.length = 0;
		for (const e of edits ?? []) {
			const edit = Array.isArray(e) ? e[0] : e;
			if (edit instanceof SnippetTextEdit) list.push(new TextEdit(edit.range, edit.snippet.value.replace(/\$\{\d+:?([^}]*)\}|\$\d+/g, '$1')));
			else if (edit) list.push(edit);
		}
	}
	has(uri: Uri) {
		return this.#edits.some(([u]) => u.toString() === uri.toString());
	}
	get(uri: Uri) {
		return this.#edits.find(([u]) => u.toString() === uri.toString())?.[1] ?? [];
	}
	entries(): [Uri, TextEdit[]][] {
		return this.#edits.map(([u, e]) => [u, [...e]]);
	}
	createFile(uri: Uri, options: { overwrite?: boolean; ignoreIfExists?: boolean; contents?: Uint8Array } = {}) {
		this.#files.push({ kind: 'create', to: uri, overwrite: options.overwrite, ignoreIfExists: options.ignoreIfExists, contents: options.contents });
	}
	renameFile(from: Uri, to: Uri, options: { overwrite?: boolean } = {}) {
		this.#files.push({ kind: 'rename', from, to, overwrite: options.overwrite });
	}
	deleteFile(uri: Uri, options: { recursive?: boolean } = {}) {
		this.#files.push({ kind: 'delete', from: uri, recursive: options.recursive });
	}
	get fileOperations() {
		return this.#files;
	}
}

export class SymbolInformation {
	location: Location;
	containerName?: string;
	tags?: number[];
	constructor(
		public name: string,
		public kind: number,
		a: string | Range,
		b?: Location | Uri,
		c?: string
	) {
		if (typeof a === 'string' || a === undefined) {
			this.containerName = a;
			this.location = b as Location;
		} else {
			this.location = new Location(b as Uri, a);
			this.containerName = c;
		}
	}
}

export class DocumentSymbol {
	children: DocumentSymbol[] = [];
	tags?: number[];
	constructor(
		public name: string,
		public detail: string,
		public kind: number,
		public range: Range,
		public selectionRange: Range
	) {}
}

export class ParameterInformation {
	constructor(
		public label: string | [number, number],
		public documentation?: string | MarkdownString
	) {}
}

export class SignatureInformation {
	parameters: ParameterInformation[] = [];
	activeParameter?: number;
	constructor(
		public label: string,
		public documentation?: string | MarkdownString
	) {}
}

export class SignatureHelp {
	signatures: SignatureInformation[] = [];
	activeSignature = 0;
	activeParameter = 0;
}

export class DocumentHighlight {
	constructor(
		public range: Range,
		public kind = 0
	) {}
}

export class CodeActionKind {
	static readonly Empty = new CodeActionKind('');
	static readonly QuickFix = new CodeActionKind('quickfix');
	static readonly Refactor = new CodeActionKind('refactor');
	static readonly RefactorExtract = new CodeActionKind('refactor.extract');
	static readonly RefactorInline = new CodeActionKind('refactor.inline');
	static readonly RefactorMove = new CodeActionKind('refactor.move');
	static readonly RefactorRewrite = new CodeActionKind('refactor.rewrite');
	static readonly Source = new CodeActionKind('source');
	static readonly SourceOrganizeImports = new CodeActionKind('source.organizeImports');
	static readonly SourceFixAll = new CodeActionKind('source.fixAll');
	static readonly Notebook = new CodeActionKind('notebook');
	constructor(readonly value: string) {}
	append(part: string) {
		return new CodeActionKind(this.value ? `${this.value}.${part}` : part);
	}
	contains(other: CodeActionKind) {
		return !this.value || other.value === this.value || other.value.startsWith(`${this.value}.`);
	}
	intersects(other: CodeActionKind) {
		return this.contains(other) || other.contains(this);
	}
}

export class CodeAction {
	edit?: WorkspaceEdit;
	diagnostics?: Diagnostic[];
	command?: unknown;
	isPreferred?: boolean;
	disabled?: { reason: string };
	constructor(
		public title: string,
		public kind?: CodeActionKind
	) {}
}

export class CodeLens {
	constructor(
		public range: Range,
		public command?: unknown
	) {}
	get isResolved() {
		return !!this.command;
	}
}

export class DocumentLink {
	tooltip?: string;
	constructor(
		public range: Range,
		public target?: Uri
	) {}
}

export class Color {
	constructor(
		readonly red: number,
		readonly green: number,
		readonly blue: number,
		readonly alpha: number
	) {}
}

export class ColorInformation {
	constructor(
		public range: Range,
		public color: Color
	) {}
}

export class ColorPresentation {
	textEdit?: TextEdit;
	additionalTextEdits?: TextEdit[];
	constructor(public label: string) {}
}

export class FoldingRange {
	constructor(
		public start: number,
		public end: number,
		public kind?: number
	) {}
}

export class SelectionRange {
	constructor(
		public range: Range,
		public parent?: SelectionRange
	) {}
}

export class CallHierarchyItem {
	detail?: string;
	tags?: number[];
	constructor(
		public kind: number,
		public name: string,
		detail: string,
		public uri: Uri,
		public range: Range,
		public selectionRange: Range
	) {
		this.detail = detail;
	}
}

export class TypeHierarchyItem extends CallHierarchyItem {}

export class InlayHintLabelPart {
	tooltip?: string | MarkdownString;
	location?: Location;
	command?: unknown;
	constructor(public value: string) {}
}

export class InlayHint {
	tooltip?: string | MarkdownString;
	textEdits?: TextEdit[];
	paddingLeft?: boolean;
	paddingRight?: boolean;
	constructor(
		public position: Position,
		public label: string | InlayHintLabelPart[],
		public kind?: number
	) {}
}

export class SemanticTokensLegend {
	constructor(
		readonly tokenTypes: string[],
		readonly tokenModifiers: string[] = []
	) {}
}

export class SemanticTokens {
	constructor(
		readonly data: Uint32Array,
		readonly resultId?: string
	) {}
}

export class SemanticTokensBuilder {
	#tokens: [number, number, number, number, number][] = [];
	constructor(readonly legend?: SemanticTokensLegend) {}
	/** Either (line, character, length, type, modifiers) or (range, type name, modifier names). */
	push(a: number | Range, b: number | string, c?: number | readonly string[], d = 0, e = 0) {
		if (typeof a === 'number') {
			this.#tokens.push([a, Number(b), Number(c), d, e]);
			return;
		}
		const type = this.legend?.tokenTypes.indexOf(String(b)) ?? -1;
		if (type < 0) throw new Error(`Unknown token type "${String(b)}"`);
		const modifiers = ((c ?? []) as readonly string[]).reduce((bits, name) => bits | (1 << Math.max(0, this.legend!.tokenModifiers.indexOf(name))), 0);
		this.#tokens.push([a.start.line, a.start.character, a.end.character - a.start.character, type, modifiers]);
	}
	/** Positions are stored relative to the token before, as VS Code does. */
	build(resultId?: string) {
		const sorted = [...this.#tokens].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
		const data: number[] = [];
		let line = 0;
		let character = 0;
		for (const [l, ch, length, type, modifiers] of sorted) {
			data.push(l - line, l === line ? ch - character : ch, length, type, modifiers);
			line = l;
			character = ch;
		}
		return new SemanticTokens(new Uint32Array(data), resultId);
	}
}

export class RelativePattern {
	readonly baseUri: Uri;
	readonly base: string;
	constructor(
		base: Uri | string | { uri: Uri },
		readonly pattern: string
	) {
		this.baseUri = typeof base === 'string' ? Uri.file(base) : base instanceof Uri ? base : base.uri;
		this.base = this.baseUri.fsPath;
	}
}

export class TreeItem {
	label?: unknown;
	id?: string;
	description?: string | boolean;
	tooltip?: unknown;
	iconPath?: unknown;
	command?: unknown;
	contextValue?: string;
	checkboxState?: unknown;
	resourceUri?: Uri;
	constructor(
		label: unknown,
		public collapsibleState = 0
	) {
		// A file may stand in for the label.
		if (label instanceof Uri) this.resourceUri = label;
		else this.label = label;
	}
}

export class ThemeIcon {
	static readonly File = new ThemeIcon('file');
	static readonly Folder = new ThemeIcon('folder');
	constructor(
		readonly id: string,
		readonly color?: ThemeColor
	) {}
}

export class ThemeColor {
	constructor(readonly id: string) {}
}

export class CancellationTokenSource {
	#emitter = new Emitter<void>();
	token = { isCancellationRequested: false, onCancellationRequested: this.#emitter.event };
	cancel() {
		if (this.token.isCancellationRequested) return;
		this.token.isCancellationRequested = true;
		this.#emitter.fire();
	}
	dispose() {
		this.#emitter.dispose();
	}
}

export class CancellationError extends Error {
	constructor() {
		super('Canceled');
		this.name = 'Canceled';
	}
}

export class FileSystemError extends Error {
	constructor(
		message?: unknown,
		readonly code = 'Unknown'
	) {
		super(String(message ?? code));
	}
	static FileNotFound = (m?: unknown) => new FileSystemError(m, 'FileNotFound');
	static FileExists = (m?: unknown) => new FileSystemError(m, 'FileExists');
	static FileNotADirectory = (m?: unknown) => new FileSystemError(m, 'FileNotADirectory');
	static FileIsADirectory = (m?: unknown) => new FileSystemError(m, 'FileIsADirectory');
	static NoPermissions = (m?: unknown) => new FileSystemError(m, 'NoPermissions');
	static Unavailable = (m?: unknown) => new FileSystemError(m, 'Unavailable');
}

export class EvaluatableExpression {
	constructor(
		public range: Range,
		public expression?: string
	) {}
}

export class TabInputText {
	constructor(readonly uri: Uri) {}
}
// For `instanceof`: the tabs CreaCore tells of all have text.
export class TabInputTextDiff {
	constructor(
		readonly original: Uri,
		readonly modified: Uri
	) {}
}
export class TabInputCustom {
	constructor(
		readonly uri: Uri,
		readonly viewType: string
	) {}
}
export class TabInputWebview {
	constructor(readonly viewType: string) {}
}

export const enums = {
	StatusBarAlignment: { Left: 1, Right: 2 },
	ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3, Four: 4, Five: 5, Six: 6, Seven: 7, Eight: 8, Nine: 9 },
	ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
	TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
	TreeItemCheckboxState: { Unchecked: 0, Checked: 1 },
	DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
	DiagnosticTag: { Unnecessary: 1, Deprecated: 2 },
	FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
	FileChangeType: { Changed: 1, Created: 2, Deleted: 3 },
	FilePermission: { Readonly: 1 },
	ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
	ExtensionMode: { Production: 1, Development: 2, Test: 3 },
	ExtensionKind: { UI: 1, Workspace: 2 },
	EndOfLine: { LF: 1, CRLF: 2 },
	UIKind: { Desktop: 1, Web: 2 },
	ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
	CompletionItemKind: {
		Text: 0, Method: 1, Function: 2, Constructor: 3, Field: 4, Variable: 5, Class: 6, Interface: 7, Module: 8, Property: 9, Unit: 10, Value: 11, Enum: 12, Keyword: 13,
		Snippet: 14, Color: 15, File: 16, Reference: 17, Folder: 18, EnumMember: 19, Constant: 20, Struct: 21, Event: 22, Operator: 23, TypeParameter: 24, User: 25, Issue: 26
	},
	CompletionItemTag: { Deprecated: 1 },
	CompletionTriggerKind: { Invoke: 0, TriggerCharacter: 1, TriggerForIncompleteCompletions: 2 },
	SymbolKind: {
		File: 0, Module: 1, Namespace: 2, Package: 3, Class: 4, Method: 5, Property: 6, Field: 7, Constructor: 8, Enum: 9, Interface: 10, Function: 11, Variable: 12, Constant: 13,
		String: 14, Number: 15, Boolean: 16, Array: 17, Object: 18, Key: 19, Null: 20, EnumMember: 21, Struct: 22, Event: 23, Operator: 24, TypeParameter: 25
	},
	SymbolTag: { Deprecated: 1 },
	DocumentHighlightKind: { Text: 0, Read: 1, Write: 2 },
	SignatureHelpTriggerKind: { Invoke: 1, TriggerCharacter: 2, ContentChange: 3 },
	TextDocumentSaveReason: { Manual: 1, AfterDelay: 2, FocusOut: 3 },
	TextDocumentChangeReason: { Undo: 1, Redo: 2 },
	TextEditorRevealType: { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 },
	TextEditorSelectionChangeKind: { Keyboard: 1, Mouse: 2, Command: 3 },
	TextEditorCursorStyle: { Line: 1, Block: 2, Underline: 3, LineThin: 4, BlockOutline: 5, UnderlineThin: 6 },
	TextEditorLineNumbersStyle: { Off: 0, On: 1, Relative: 2, Interval: 3 },
	DecorationRangeBehavior: { OpenOpen: 0, ClosedClosed: 1, OpenClosed: 2, ClosedOpen: 3 },
	OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
	IndentAction: { None: 0, Indent: 1, IndentOutdent: 2, Outdent: 3 },
	FoldingRangeKind: { Comment: 1, Imports: 2, Region: 3 },
	CodeActionTriggerKind: { Invoke: 1, Automatic: 2 },
	InlayHintKind: { Type: 1, Parameter: 2 },
	LanguageStatusSeverity: { Information: 0, Warning: 1, Error: 2 },
	QuickPickItemKind: { Separator: -1, Default: 0 },
	InputBoxValidationSeverity: { Info: 1, Warning: 2, Error: 3 },
	NotebookCellKind: { Markup: 1, Code: 2 },
	DebugConsoleMode: { Separate: 0, MergeWithParent: 1 },
	TaskRevealKind: { Always: 1, Silent: 2, Never: 3 },
	TaskPanelKind: { Shared: 1, Dedicated: 2, New: 3 },
	TaskScope: { Global: 1, Workspace: 2 },
	EnvironmentVariableMutatorType: { Replace: 1, Append: 2, Prepend: 3 },
	CommentMode: { Editing: 0, Preview: 1 },
	CommentThreadCollapsibleState: { Collapsed: 0, Expanded: 1 },
	LogLevel: { Off: 0, Trace: 1, Debug: 2, Info: 3, Warning: 4, Error: 5 },
	TerminalLocation: { Panel: 1, Editor: 2 },
	TerminalExitReason: { Unknown: 0, Shutdown: 1, Process: 2, User: 3, Extension: 4 }
};

export const classes = {
	Disposable,
	EventEmitter: Emitter,
	Position,
	Range,
	Selection,
	Uri,
	Location,
	Diagnostic,
	DiagnosticRelatedInformation,
	MarkdownString,
	Hover,
	SnippetString,
	CompletionItem,
	CompletionList,
	TextEdit,
	SnippetTextEdit,
	WorkspaceEdit,
	SymbolInformation,
	DocumentSymbol,
	ParameterInformation,
	SignatureInformation,
	SignatureHelp,
	DocumentHighlight,
	CodeAction,
	CodeActionKind,
	CodeLens,
	DocumentLink,
	Color,
	ColorInformation,
	ColorPresentation,
	FoldingRange,
	SelectionRange,
	CallHierarchyItem,
	TypeHierarchyItem,
	InlayHint,
	InlayHintLabelPart,
	SemanticTokensLegend,
	SemanticTokens,
	SemanticTokensBuilder,
	RelativePattern,
	TreeItem,
	ThemeIcon,
	ThemeColor,
	CancellationTokenSource,
	CancellationError,
	FileSystemError,
	EvaluatableExpression,
	TabInputText,
	TabInputTextDiff,
	TabInputCustom,
	TabInputWebview
};

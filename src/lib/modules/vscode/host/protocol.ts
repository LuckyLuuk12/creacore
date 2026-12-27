/** Messages between the app and an extension host (the web worker or the Node.js process). */

/** Zero-based [startLine, startCharacter, endLine, endCharacter], as VS Code counts. */
export type RangeData = [number, number, number, number];
/** Zero-based [line, character]. */
export type PositionData = [number, number];

export interface DocumentData {
	path: string;
	languageId: string;
	version: number;
	/** Text with LF line breaks (offsets match the editor's). */
	text: string;
	dirty: boolean;
	eol: 'lf' | 'crlf';
}

/** A change by offsets into the text before the change; a list is applied last first. */
export interface TextChange {
	from: number;
	to: number;
	insert: string;
}

export interface EditorData {
	path: string;
	/** Selections as [anchorLine, anchorCharacter, activeLine, activeCharacter]. */
	selections: RangeData[];
	tabSize: number;
	insertSpaces: boolean;
}

/** A Git repository of the open folder, for extensions that build on VS Code's Git extension. */
export interface RepositoryData {
	root: string;
	branch?: string;
	commit?: string;
	upstream?: string;
	ahead: number;
	behind: number;
	remotes: { name: string; url: string }[];
}

export interface HostState {
	workspaceFolder?: string;
	/** `vscode.settings`: user values by full key. */
	settings: Record<string, unknown>;
	colorScheme: 'light' | 'dark';
	/** Folder where extensions keep data (Node.js host only). */
	storageRoot?: string;
	/** Address webviews load files from, ending in "/" (desktop app only). */
	webviewBase?: string;
	/** The link scheme that runs commands, new in every session (see `trustedLinks`). */
	commandScheme?: string;
	/** Colors the extensions declare, by id. */
	colors?: Record<string, { dark?: string; light?: string }>;
	/** Not there while Git is turned off. */
	repositories?: RepositoryData[] | null;
}

/** Language features the app asks the host for. */
export type Feature =
	| 'definition'
	| 'declaration'
	| 'typeDefinition'
	| 'implementation'
	| 'references'
	| 'hover'
	| 'completion'
	| 'resolveCompletion'
	| 'documentSymbols'
	| 'workspaceSymbols'
	| 'prepareRename'
	| 'rename'
	| 'formatting'
	| 'signatureHelp'
	| 'documentHighlights'
	| 'codeActions'
	| 'applyCodeAction'
	| 'codeLenses'
	| 'inlayHints'
	| 'documentLinks'
	| 'openDocumentLink'
	| 'semanticTokens'
	| 'foldingRanges'
	| 'colors'
	| 'colorEdits'
	| 'selectionRanges'
	| 'willSave'
	| 'runStored';

export interface ProvideRequest {
	feature: Feature;
	path?: string;
	position?: PositionData;
	/** Feature specific: the new name, the query, the completion index, format options... */
	argument?: unknown;
}

export interface LoadMessage {
	type: 'load';
	id: string;
	extensionPath: string;
	/** Entry file, relative to the extension folder. */
	main: string;
	/** Web host only: the extension's files read ahead, by relative path. */
	files?: Record<string, string>;
	manifest: unknown;
	/** Default values of the settings the extension declares. */
	defaults: Record<string, unknown>;
	mementos: Record<string, string>;
}

export type ToHost =
	| { type: 'init'; state: HostState }
	| { type: 'state'; state: Partial<HostState> }
	| { type: 'docOpen'; doc: DocumentData }
	| { type: 'docChange'; path: string; version: number; changes: TextChange[]; dirty: boolean }
	| { type: 'docSave'; path: string }
	| { type: 'docClose'; path: string }
	| { type: 'editor'; editor: EditorData | null }
	| { type: 'fileEvent'; kind: 'create' | 'change' | 'delete'; path: string }
	| LoadMessage
	| { type: 'activate'; id: string; requestId: number }
	| { type: 'command'; command: string; args: unknown[]; requestId: number }
	| ({ type: 'provide'; requestId: number } & ProvideRequest)
	/** The answer is no longer needed. */
	| { type: 'cancel'; requestId: number }
	/** Something happened in what an extension shows (see ui.ts). */
	| { type: 'ui'; name: string; args: unknown[] }
	| { type: 'askUi'; name: string; args: unknown[]; requestId: number }
	| { type: 'result'; requestId: number; value?: unknown; error?: string };

export interface DiagnosticData {
	range: RangeData;
	/** 0 error, 1 warning, 2 information, 3 hint. */
	severity: number;
	message: string;
	source?: string;
	code?: string;
	/** 1 unnecessary (faded), 2 deprecated (struck through). */
	tags?: number[];
}

/** Style of a decoration type, from VS Code's DecorationRenderOptions. */
export interface DecorationStyle {
	isWholeLine?: boolean;
	/** CSS for the decorated text, already chosen for the color scheme. */
	css: Record<string, string>;
	before?: { contentText?: string; css: Record<string, string> };
	after?: { contentText?: string; css: Record<string, string> };
}

/** Text and look of one decorated range, over those of its type. */
export interface DecorationItem {
	range: RangeData;
	style?: DecorationStyle;
	/** Markdown shown when pointing at it. */
	hover?: string;
}

export type FromHost =
	/** A call into the app; requestId 0 expects no answer. */
	| { type: 'call'; requestId: number; method: string; args: unknown[] }
	| { type: 'result'; requestId: number; value?: unknown; error?: string }
	| { type: 'unsupported'; id: string; api: string }
	| { type: 'log'; id: string; level: 'info' | 'warn' | 'error'; message: string }
	| { type: 'diagnostics'; owner: string; entries: [string, DiagnosticData[]][]; clear?: boolean }
	| { type: 'decorationType'; key: string; style: DecorationStyle | null }
	| { type: 'decorations'; path: string; key: string; ranges: (RangeData | DecorationItem)[] }
	/** A provider appeared or has new answers. */
	| { type: 'refresh'; feature: Feature }
	| { type: 'completionTriggers'; characters: string[] }
	| { type: 'ready' };

// ---- results of `provide`, as plain data -------------------------------------------------

export interface LocationData {
	path: string;
	range: RangeData;
}

export interface HoverData {
	/** Markdown blocks. */
	contents: string[];
	range?: RangeData;
}

export interface EditData {
	path: string;
	range: RangeData;
	newText: string;
}

export interface CompletionData {
	label: string;
	/** VS Code's CompletionItemKind. */
	kind?: number;
	detail?: string;
	documentation?: string;
	insertText: string;
	snippet?: boolean;
	range?: RangeData;
	filterText?: string;
	sortText?: string;
	preselect?: boolean;
	additionalEdits?: EditData[];
	/** A command runs after inserting (`runStored` with this number). */
	command?: number;
	/** Index into the host's last list, for resolving details later. */
	index: number;
}

export interface SymbolData {
	name: string;
	/** VS Code's SymbolKind. */
	kind: number;
	detail?: string;
	path?: string;
	range: RangeData;
	selectionRange: RangeData;
	depth: number;
	container?: string;
}

export interface SignatureData {
	label: string;
	documentation?: string;
	parameters: { label: string | [number, number]; documentation?: string }[];
	activeParameter: number;
}

export interface CodeActionData {
	title: string;
	/** "quickfix", "refactor.extract", ... */
	kind?: string;
	preferred?: boolean;
	/** Why it cannot be used now. */
	disabled?: string;
	/** For `applyCodeAction`. */
	index: number;
}

export interface CodeLensData {
	range: RangeData;
	title: string;
	tooltip?: string;
	/** For `runStored`; without it the lens only shows text. */
	command?: number;
}

export interface InlayHintData {
	position: PositionData;
	label: string;
	/** 1 type, 2 parameter. */
	kind?: number;
	before?: boolean;
	after?: boolean;
	tooltip?: string;
}

export interface DocumentLinkData {
	range: RangeData;
	target?: string;
	tooltip?: string;
	index: number;
}

export interface ColorData {
	range: RangeData;
	/** Red, green, blue and alpha, each from 0 to 1. */
	color: [number, number, number, number];
	/** For `colorEdits`. */
	index: number;
}

export interface SemanticTokensData {
	types: string[];
	modifiers: string[];
	/** Five numbers per token: line, character, length, index into `types`, modifier bits. */
	data: number[];
}

/** A row of an extension's tree view. */
export interface TreeItemData {
	handle: string;
	label: string;
	description?: string;
	tooltip?: string;
	icon?: { codicon: string } | { light: string; dark: string };
	/** File whose icon and name it takes. */
	resource?: string;
	/** 0 no children, 1 collapsed, 2 expanded. */
	state: number;
	/** `viewItem` in menu conditions. */
	context?: string;
	/** Clicking it runs a command. */
	runs?: boolean;
	checked?: boolean;
}

export interface WebviewData {
	id: string;
	viewType: string;
	title: string;
	focus: boolean;
	options: { enableScripts?: boolean; localResourceRoots?: readonly unknown[]; retainContextWhenHidden?: boolean };
}

/**
 * TextMate grammars of extensions (`contributes.grammars`), as languages of
 * the code editor. The engine is VS Code's own (vscode-textmate with the
 * Oniguruma regular expressions) and loads with the first file that needs it.
 * It works line by line, which is what CodeMirror's stream languages do too,
 * so everything that reads the syntax tree works with these languages.
 */
import { foldService, StreamLanguage, type StreamParser } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import { tags as t, type Tag } from '@lezer/highlight';
import type { IGrammar, IRawGrammar, StateStack } from 'vscode-textmate';
import type { ExtensionManifest } from './registry';

export interface GrammarContribution {
	/** The extension it comes from. */
	extension: string;
	language?: string;
	scopeName: string;
	path: string;
	/** Grammars it adds rules to. */
	injectTo?: string[];
}

/** The parts of a language configuration file the editor uses. */
export interface LanguageConfiguration {
	comments?: { lineComment?: string | { comment?: string } | null; blockComment?: [string, string] | null };
	autoClosingPairs?: ([string, string] | { open: string; close: string })[];
	brackets?: [string, string][];
	indentationRules?: { increaseIndentPattern?: Pattern; decreaseIndentPattern?: Pattern };
	folding?: { markers?: { start?: string; end?: string } };
}
type Pattern = string | { pattern: string; flags?: string };

const list = (manifest: ExtensionManifest, key: string): Record<string, unknown>[] => {
	const value = (manifest.contributes as Record<string, unknown> | undefined)?.[key];
	return Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : [];
};

export function contributedGrammars(extensions: { id: string; manifest: ExtensionManifest }[]): GrammarContribution[] {
	return extensions.flatMap(({ id, manifest }) =>
		list(manifest, 'grammars').flatMap((g) =>
			typeof g.scopeName === 'string' && typeof g.path === 'string'
				? [{ extension: id, scopeName: g.scopeName, path: g.path, language: typeof g.language === 'string' ? g.language : undefined, injectTo: Array.isArray(g.injectTo) ? g.injectTo.filter((s): s is string => typeof s === 'string') : undefined }]
				: []
		)
	);
}

/** Where the configuration of a language is, and what it is called. */
export function languageDetails(extensions: { id: string; manifest: ExtensionManifest }[], language: string): { label?: string; configuration?: { extension: string; path: string } } {
	const out: ReturnType<typeof languageDetails> = {};
	for (const { id, manifest } of extensions)
		for (const l of list(manifest, 'languages')) {
			if (l.id !== language) continue;
			if (Array.isArray(l.aliases) && typeof l.aliases[0] === 'string') out.label ??= l.aliases[0];
			if (typeof l.configuration === 'string') out.configuration ??= { extension: id, path: l.configuration };
		}
	return out;
}

// ---- colors --------------------------------------------------------------------------------

/** The editor's syntax tags by name (names go into the syntax tree). */
const TAGS: Record<string, Tag> = {
	keyword: t.keyword,
	controlKeyword: t.controlKeyword,
	string: t.string,
	number: t.number,
	comment: t.comment,
	functionName: t.function(t.variableName),
	typeName: t.typeName,
	variableName: t.variableName,
	propertyName: t.propertyName,
	tagName: t.tagName,
	attributeName: t.attributeName,
	operator: t.operator,
	heading: t.heading,
	link: t.link,
	invalid: t.invalid,
	emphasis: t.emphasis,
	strong: t.strong,
	strikethrough: t.strikethrough,
	meta: t.meta
};

/** Tag ← TextMate scope; a scope takes the longest entry it starts with. An empty tag stays plain. */
const SCOPES: Record<string, string> = {
	comment: 'comment',
	string: 'string',
	'string.other.link': 'link',
	'string.unquoted': 'string',
	constant: 'number',
	'constant.character.escape': 'number',
	'constant.other.color': 'number',
	'constant.other.reference': 'propertyName',
	keyword: 'keyword',
	'keyword.control': 'controlKeyword',
	'keyword.operator': 'operator',
	'keyword.operator.new': 'keyword',
	'keyword.operator.expression': 'keyword',
	'keyword.operator.word': 'keyword',
	'keyword.operator.logical.python': 'keyword',
	'keyword.other.unit': 'number',
	storage: 'keyword',
	'storage.type.function.arrow': 'operator',
	'entity.name': 'typeName',
	'entity.name.function': 'functionName',
	'entity.name.tag': 'tagName',
	'entity.name.section': 'heading',
	'entity.name.label': 'propertyName',
	'entity.name.variable': 'variableName',
	'entity.other.attribute-name': 'attributeName',
	'entity.other.inherited-class': 'typeName',
	support: 'typeName',
	'support.function': 'functionName',
	'support.constant': 'number',
	'support.variable': 'variableName',
	'support.variable.property': 'propertyName',
	'support.type.property-name': 'propertyName',
	variable: 'variableName',
	'variable.function': 'functionName',
	'variable.language': 'keyword',
	'variable.other.property': 'propertyName',
	'variable.other.object.property': 'propertyName',
	'variable.other.constant.property': 'propertyName',
	'meta.object-literal.key': 'propertyName',
	'meta.preprocessor': 'meta',
	'meta.embedded': '',
	'meta.template.expression': '',
	'punctuation.definition.tag': 'tagName',
	'punctuation.separator': 'operator',
	'punctuation.terminator': 'operator',
	'punctuation.accessor': 'operator',
	'punctuation.section': 'operator',
	'markup.heading': 'heading',
	'markup.bold': 'strong',
	'markup.italic': 'emphasis',
	'markup.strikethrough': 'strikethrough',
	'markup.underline.link': 'link',
	'markup.inline.raw': 'string',
	'markup.fenced_code': '',
	'markup.raw': 'string',
	'markup.inserted': 'string',
	'markup.deleted': 'invalid',
	'markup.changed': 'controlKeyword',
	invalid: 'invalid'
};

const known = new Map<string, string | undefined>();
function tagOf(scope: string): string | undefined {
	if (known.has(scope)) return known.get(scope);
	let found: string | undefined;
	for (let part = scope; part && found === undefined; part = part.includes('.') ? part.slice(0, part.lastIndexOf('.')) : '') found = SCOPES[part];
	known.set(scope, found);
	return found;
}

/** The tag of a token: the innermost of its scopes that has one. Null: plain text. */
export function scopeTag(scopes: readonly string[]): string | null {
	for (let i = scopes.length - 1; i >= 0; i--) {
		const tag = tagOf(scopes[i]!);
		if (tag !== undefined) return tag || null;
	}
	return null;
}

// ---- grammars that VS Code has itself -----------------------------------------------------------

/** Grammars extensions refer to without bringing them: file in tm-grammars by scope. */
const BASE: Record<string, string> = {
	'source.js': 'javascript',
	'source.js.jsx': 'jsx',
	'source.ts': 'typescript',
	'source.tsx': 'tsx',
	'source.css': 'css',
	'source.css.scss': 'scss',
	'source.css.less': 'less',
	'source.sass': 'sass',
	'source.stylus': 'stylus',
	'source.json': 'json',
	'source.json.comments': 'jsonc',
	'source.yaml': 'yaml',
	'text.html.basic': 'html',
	'text.html.derivative': 'html-derivative',
	'text.html.markdown': 'markdown',
	'text.xml': 'xml',
	'text.pug': 'pug',
	'source.coffee': 'coffee',
	'source.sql': 'sql',
	'source.python': 'python',
	'source.regexp.python': 'regexp',
	'source.shell': 'shellscript',
	'source.c': 'c',
	'source.cpp': 'cpp',
	'source.cpp.embedded.macro': 'cpp-macro',
	'source.cs': 'csharp',
	'source.java': 'java',
	'source.lua': 'lua',
	'source.ruby': 'ruby',
	'source.rust': 'rust',
	'source.go': 'go',
	'source.julia': 'julia',
	'source.r': 'r',
	'source.haskell': 'haskell',
	'source.glsl': 'glsl',
	'source.php': 'php',
	'source.perl': 'perl',
	'source.diff': 'diff',
	'source.gnuplot': 'gnuplot',
	'source.toml': 'toml'
};
const baseFiles = import.meta.glob<IRawGrammar>(
	'/node_modules/tm-grammars/grammars/{javascript,jsx,typescript,tsx,css,scss,less,sass,stylus,json,jsonc,yaml,html,html-derivative,markdown,xml,pug,coffee,sql,python,regexp,shellscript,c,cpp,cpp-macro,csharp,java,lua,ruby,rust,go,julia,r,haskell,glsl,php,perl,diff,gnuplot,toml}.json',
	{ import: 'default' }
);

// ---- the engine ----------------------------------------------------------------------------

/** Reads a text file of an extension. */
export type ReadExtensionFile = (extension: string, path: string) => Promise<string>;

type Engine = typeof import('vscode-textmate') & { onig: Promise<import('vscode-textmate').IOnigLib> };
let engine: Promise<Engine> | undefined;

function loadEngine(): Promise<Engine> {
	engine ??= (async () => {
		const [textmate, oniguruma, { default: wasm }] = await Promise.all([import('vscode-textmate'), import('vscode-oniguruma'), import('vscode-oniguruma/release/onig.wasm?url')]);
		// Both are CommonJS: what they export can be under `default`.
		const tm = 'Registry' in textmate ? textmate : (textmate as unknown as { default: typeof import('vscode-textmate') }).default;
		const og = 'loadWASM' in oniguruma ? oniguruma : (oniguruma as unknown as { default: typeof import('vscode-oniguruma') }).default;
		await og.loadWASM(await readWasm(wasm));
		return { ...tm, onig: Promise.resolve({ createOnigScanner: (patterns: string[]) => new og.OnigScanner(patterns), createOnigString: (text: string) => new og.OnigString(text) }) };
	})();
	engine.catch(() => (engine = undefined));
	return engine;
}

/** Replaced in tests, which have no server to fetch from. */
export const wasmReader = { read: async (url: string): Promise<ArrayBuffer> => (await fetch(url)).arrayBuffer() };
const readWasm = (url: string) => wasmReader.read(url);

/** Longer lines stay plain from there on, as in VS Code: they would hold everything up. */
const MAX_LINE = 20_000;
/** What one line may take, in milliseconds. */
const LINE_TIME = 300;

/** The grammars of the installed extensions, each loaded when a file needs it. */
export class GrammarSet {
	#registry: Promise<import('vscode-textmate').Registry> | undefined;
	#languages = new Map<string, Promise<Extension>>();

	constructor(
		readonly contributions: GrammarContribution[],
		private readonly read: ReadExtensionFile
	) {}

	has(language: string): boolean {
		return this.contributions.some((g) => g.language === language);
	}

	#load(): Promise<import('vscode-textmate').Registry> {
		this.#registry ??= loadEngine().then(
			(tm) =>
				new tm.Registry({
					onigLib: tm.onig,
					loadGrammar: async (scope) => {
						const own = this.contributions.find((g) => g.scopeName === scope);
						try {
							if (own) return tm.parseRawGrammar(await this.read(own.extension, own.path), own.path);
							const base = BASE[scope] && baseFiles[`/node_modules/tm-grammars/grammars/${BASE[scope]}.json`];
							return base ? await base() : null;
						} catch {
							// A part that is missing or broken stays plain; the rest works.
							return null;
						}
					},
					getInjections: (scope) => {
						// Rules for "a.b" also go into "a.b.c".
						const parts = scope.split('.');
						const names = parts.map((_, i) => parts.slice(0, i + 1).join('.'));
						return this.contributions.filter((g) => g.injectTo?.some((s) => names.includes(s))).map((g) => g.scopeName);
					}
				})
		);
		return this.#registry;
	}

	async grammar(scope: string): Promise<{ grammar: IGrammar; initial: StateStack } | undefined> {
		const [registry, { INITIAL }] = await Promise.all([this.#load(), loadEngine()]);
		const grammar = await registry.loadGrammar(scope);
		return grammar ? { grammar, initial: INITIAL } : undefined;
	}

	/** A language as an extension of the editor. `configuration` is read once. */
	language(language: string, configuration: () => Promise<LanguageConfiguration | undefined>, fallback?: () => Promise<Extension>): Promise<Extension> {
		let loading = this.#languages.get(language);
		if (!loading) {
			loading = (async () => {
				const scope = this.contributions.find((g) => g.language === language)!.scopeName;
				const [found, config, own] = await Promise.all([this.grammar(scope), configuration().catch(() => undefined), fallback?.().catch(() => undefined)]);
				if (!found) {
					if (own) return own;
					throw new Error(`the grammar ${scope} could not be read`);
				}
				const parser = streamParser(language, found.grammar, found.initial, config ?? {});
				// Without a configuration, comments and brackets stay those of the language it stands in for.
				if (!config && own instanceof StreamLanguage) parser.languageData = { ...(own as unknown as { streamParser: StreamParser<unknown> }).streamParser.languageData };
				return [StreamLanguage.define(parser), indentationFolding(config?.folding?.markers)];
			})();
			this.#languages.set(language, loading);
			loading.catch(() => this.#languages.delete(language));
		}
		return loading;
	}
}

interface LineState {
	stack: StateStack;
	/** Ends and tags of the tokens of the current line. */
	tokens: { end: number; tag: string | null }[];
	next: number;
	/** Indentation of the last line with text, and whether the next one goes deeper. */
	indent: number;
	deeper: boolean;
}

function expression(pattern: Pattern | undefined): RegExp | undefined {
	if (!pattern) return undefined;
	try {
		return typeof pattern === 'string' ? new RegExp(pattern) : new RegExp(pattern.pattern, pattern.flags?.replace(/[gy]/g, ''));
	} catch {
		return undefined;
	}
}

/** Characters the editor can close by itself: one character that is its own end, or a bracket. */
const CLOSES: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };

export function languageData(config: LanguageConfiguration): Record<string, unknown> {
	const data: Record<string, unknown> = {};
	const line = typeof config.comments?.lineComment === 'string' ? config.comments.lineComment : config.comments?.lineComment?.comment;
	const block = config.comments?.blockComment;
	const tokens = { ...(line ? { line } : {}), ...(block?.length === 2 ? { block: { open: block[0], close: block[1] } } : {}) };
	if (Object.keys(tokens).length) data.commentTokens = tokens;
	const pairs = (config.autoClosingPairs ?? config.brackets)?.map((p) => (Array.isArray(p) ? p : [p?.open, p?.close]));
	const brackets = pairs?.filter(([open, close]) => open?.length === 1 && close === (CLOSES[open] ?? open)).map(([open]) => open);
	if (brackets?.length) data.closeBrackets = { brackets: [...new Set(brackets)] };
	const less = expression(config.indentationRules?.decreaseIndentPattern);
	if (less) data.indentOnInput = less;
	return data;
}

export function streamParser(name: string, grammar: IGrammar, initial: StateStack, config: LanguageConfiguration): StreamParser<LineState> {
	const more = expression(config.indentationRules?.increaseIndentPattern);
	const less = expression(config.indentationRules?.decreaseIndentPattern);
	const read = (state: LineState, text: string) => {
		const line = text.length > MAX_LINE ? text.slice(0, MAX_LINE) : text;
		const result = grammar.tokenizeLine(line, state.stack, LINE_TIME);
		state.stack = result.ruleStack;
		state.next = 0;
		state.tokens = [];
		for (const token of result.tokens) {
			const end = Math.min(token.endIndex, line.length);
			const tag = scopeTag(token.scopes);
			const last = state.tokens.at(-1);
			if (last?.tag === tag) last.end = end;
			else state.tokens.push({ end, tag });
		}
	};
	return {
		name,
		tokenTable: TAGS,
		languageData: languageData(config),
		startState: () => ({ stack: initial, tokens: [], next: 0, indent: 0, deeper: false }),
		copyState: (state) => ({ ...state }),
		blankLine: (state) => read(state, ''),
		token(stream, state) {
			if (stream.sol()) {
				read(state, stream.string);
				if (/\S/.test(stream.string)) {
					state.indent = stream.indentation();
					state.deeper = !!more?.test(stream.string);
				}
			}
			while (state.next < state.tokens.length && state.tokens[state.next]!.end <= stream.pos) state.next++;
			const token = state.tokens[state.next];
			if (!token) {
				stream.skipToEnd();
				return null;
			}
			stream.pos = token.end;
			return token.tag;
		},
		indent: more || less ? (state, after, context) => Math.max(0, state.indent + (state.deeper ? context.unit : 0) - (less?.test(after) ? context.unit : 0)) : undefined
	};
}

// ---- folding ---------------------------------------------------------------------------------

/** How many lines are looked at for the end of a fold. */
const MAX_FOLD = 5000;

/** Folds what is indented deeper than the line above it, and between the markers of the language. */
export function indentationFolding(markers?: { start?: string; end?: string }): Extension {
	const start = expression(markers?.start);
	const end = expression(markers?.end);
	return foldService.of((state, from) => foldAt(state, from, start, end));
}

function foldAt(state: EditorState, from: number, start?: RegExp, end?: RegExp): { from: number; to: number } | null {
	const { doc } = state;
	const line = doc.lineAt(from);
	if (!/\S/.test(line.text)) return null;
	const limit = Math.min(doc.lines, line.number + MAX_FOLD);
	if (start && end && start.test(line.text)) {
		let depth = 1;
		for (let n = line.number + 1; n <= limit; n++) {
			const { text, to } = doc.line(n);
			if (end.test(text)) depth--;
			else if (start.test(text)) depth++;
			if (!depth) return { from: line.to, to };
		}
		return null;
	}
	const width = (text: string) => {
		let columns = 0;
		for (const c of text) {
			if (c === '\t') columns += state.tabSize - (columns % state.tabSize);
			else if (c === ' ') columns++;
			else return columns;
		}
		return -1;
	};
	const own = width(line.text);
	let last: number | undefined;
	for (let n = line.number + 1; n <= limit; n++) {
		const next = doc.line(n);
		const columns = width(next.text);
		if (columns < 0) continue;
		if (columns <= own) break;
		last = next.to;
	}
	return last === undefined ? null : { from: line.to, to: last };
}

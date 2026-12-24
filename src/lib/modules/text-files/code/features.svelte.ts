/**
 * Language features of the code editor (hover, go to definition, find
 * references, completion, rename, formatting, problems), answered by
 * providers that other modules register: the VS Code extensions module
 * forwards them to language extensions. Without a provider the editor
 * keeps its own heuristics.
 *
 * Positions are zero-based line and character, as VS Code and language
 * servers count; ranges are [startLine, startCharacter, endLine, endCharacter].
 *
 * This part is there from the start, so nothing in it may load CodeMirror:
 * what shows the answers in an editor is in intelligence.svelte.ts.
 */
import type { Text } from '@codemirror/state';
import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';

export type CodeRange = [number, number, number, number];
export type CodePosition = [number, number];

export interface CodeLocation {
	path: string;
	range: CodeRange;
}

export interface CodeEdit {
	/** Empty: the file the request was about. */
	path: string;
	range: CodeRange;
	newText: string;
}

export interface CodeCompletion {
	/** Runs after it was inserted. */
	after?(): void;
	label: string;
	/** VS Code's CompletionItemKind. */
	kind?: number;
	detail?: string;
	/** Markdown. */
	documentation?: string;
	insertText: string;
	/** `insertText` uses snippet syntax (`${1:name}`). */
	snippet?: boolean;
	range?: CodeRange;
	filterText?: string;
	sortText?: string;
	preselect?: boolean;
	additionalEdits?: CodeEdit[];
	/** Details that are expensive to compute, asked for when the item is shown. */
	resolve?: () => Promise<{ detail?: string; documentation?: string; additionalEdits?: CodeEdit[] } | null>;
}

export interface CodeSymbol {
	name: string;
	/** VS Code's SymbolKind. */
	kind: number;
	detail?: string;
	path?: string;
	range: CodeRange;
	selectionRange: CodeRange;
	depth: number;
	container?: string;
}

export interface CodeSignature {
	label: string;
	documentation?: string;
	parameters: { label: string | [number, number]; documentation?: string }[];
	activeParameter: number;
}

export interface LanguageFeatureProvider {
	id: string;
	/** Whether the provider may answer for this file (cheap: asked before every request). */
	handles(path: string): boolean;
	/** Turns markdown from the provider into safe HTML. */
	renderMarkdown(markdown: string): string;
	definition?(path: string, position: CodePosition, kind: 'definition' | 'declaration' | 'typeDefinition' | 'implementation'): Promise<CodeLocation[]>;
	references?(path: string, position: CodePosition): Promise<CodeLocation[]>;
	hover?(path: string, position: CodePosition): Promise<{ markdown: string[]; range?: CodeRange } | null>;
	completion?(path: string, position: CodePosition, trigger?: string): Promise<{ items: CodeCompletion[]; incomplete?: boolean } | null>;
	completionTriggers?(): string[];
	symbols?(path: string): Promise<CodeSymbol[]>;
	workspaceSymbols?(query: string): Promise<CodeSymbol[]>;
	prepareRename?(path: string, position: CodePosition): Promise<{ range: CodeRange | null; placeholder?: string } | { error: string } | null>;
	rename?(path: string, position: CodePosition, newName: string): Promise<{ edits: CodeEdit[] } | { error: string } | null>;
	format?(path: string, options: { tabSize: number; insertSpaces: boolean }): Promise<CodeEdit[] | null>;
	signatureHelp?(path: string, position: CodePosition, trigger?: string): Promise<CodeSignature | null>;
	signatureTriggers?(): string[];
	/** Fixes and refactorings for a selection (or the problems at the cursor). */
	codeActions?(path: string, range: CodeRange, only?: string): Promise<CodeAction[]>;
	/** Small texts above lines, such as "3 references" or "Run". */
	lenses?(path: string): Promise<CodeLens[] | null>;
	/** Small texts inside lines, such as parameter names and inferred types. */
	hints?(path: string, range: CodeRange): Promise<CodeHint[] | null>;
	links?(path: string): Promise<CodeLink[] | null>;
	/** Other places of what the cursor is on. */
	highlights?(path: string, position: CodePosition): Promise<CodeRange[] | null>;
	/** Colors that follow from meaning rather than from the grammar. */
	tokens?(path: string): Promise<CodeTokens | null>;
	/** Parts that can be folded, as first and last line. */
	folds?(path: string): Promise<[number, number][] | null>;
	/** Colors written in the text. */
	colors?(path: string): Promise<CodeColor[] | null>;
	/** What holds the cursor or selection, from the inside out. */
	enclosing?(path: string, range: CodeRange): Promise<CodeRange[] | null>;
	/** A link in the provider's markdown was clicked. Returns whether it was one of its own. */
	followLink?(href: string): boolean;
	/** Calls back when lenses, hints, links or tokens should be asked again. */
	onDidChange?(listener: () => void): () => void;
}

export interface CodeAction {
	title: string;
	kind?: string;
	preferred?: boolean;
	/** Why it cannot be used now. */
	disabled?: string;
	run(): Promise<unknown>;
}

export interface CodeLens {
	range: CodeRange;
	title: string;
	tooltip?: string;
	run?(): void;
}

export interface CodeHint {
	position: CodePosition;
	label: string;
	before?: boolean;
	after?: boolean;
	tooltip?: string;
}

export interface CodeLink {
	range: CodeRange;
	tooltip?: string;
	open(): void;
}

export interface CodeColor {
	range: CodeRange;
	/** For CSS. */
	css: string;
	/** `#rrggbb` for the color picker. */
	hex: string;
	/** Edits that write another color there, as the language does. */
	change(hex: string): Promise<CodeEdit[] | null>;
}

export interface CodeTokens {
	types: string[];
	modifiers: string[];
	/** Five numbers per token: line, character, length, index into `types`, modifier bits. */
	data: number[];
}

// ---- providers --------------------------------------------------------------------------

const providers = new Set<LanguageFeatureProvider>();

export function registerLanguageFeatures(provider: LanguageFeatureProvider): Disposable {
	providers.add(provider);
	const stop = provider.onDidChange?.(providersChanged);
	providersChanged();
	return toDisposable(() => {
		stop?.();
		providers.delete(provider);
		providersChanged();
	});
}

const providerListeners = new Set<() => void>();
const providersChanged = () => providerListeners.forEach((l) => l());

/** Called when a provider comes, goes or has new answers. */
export function onProvidersChanged(listener: () => void): () => void {
	providerListeners.add(listener);
	return () => providerListeners.delete(listener);
}

export function providersFor(path: string | undefined): LanguageFeatureProvider[] {
	if (!path) return [];
	return [...providers].filter((p) => {
		try {
			return p.handles(path);
		} catch {
			return false;
		}
	});
}

/** Asks every provider; one that fails gives nothing instead of breaking the rest. */
export async function askAll<T>(path: string | undefined, ask: (p: LanguageFeatureProvider) => Promise<T> | undefined): Promise<NonNullable<Awaited<T>>[]> {
	const results = await Promise.all(
		providersFor(path).map(async (p) => {
			try {
				return await ask(p);
			} catch {
				return undefined;
			}
		})
	);
	return results.filter((r): r is NonNullable<Awaited<T>> => r !== undefined && r !== null);
}

// ---- problems (diagnostics) ----------------------------------------------------------------

export interface CodeDiagnostic {
	range: CodeRange;
	/** 0 error, 1 warning, 2 information, 3 hint. */
	severity: number;
	message: string;
	source?: string;
	code?: string;
	tags?: number[];
}

export const pathKey = (path: string) => {
	const p = path.replace(/\\/g, '/');
	return /^[a-z]:/i.test(p) ? p.toLowerCase() : p;
};

class DiagnosticStore {
	#byPath = new Map<string, { path: string; owners: Map<string, CodeDiagnostic[]> }>();
	#listeners = new Set<(key: string) => void>();
	version = $state(0);

	set(owner: string, path: string, items: CodeDiagnostic[]) {
		const key = pathKey(path);
		let entry = this.#byPath.get(key);
		if (!entry) {
			if (!items.length) return;
			entry = { path, owners: new Map() };
			this.#byPath.set(key, entry);
		}
		if (items.length) entry.owners.set(owner, items);
		else entry.owners.delete(owner);
		if (!entry.owners.size) this.#byPath.delete(key);
		this.#changed(key);
	}

	/** Removes everything one owner (a provider, a diagnostic collection) reported. */
	clearOwner(owner: string) {
		for (const [key, entry] of this.#byPath) {
			if (!entry.owners.delete(owner)) continue;
			if (!entry.owners.size) this.#byPath.delete(key);
			this.#changed(key);
		}
	}

	clearOwners(prefix: string) {
		for (const [key, entry] of this.#byPath) {
			let changed = false;
			for (const owner of [...entry.owners.keys()]) if (owner.startsWith(prefix)) changed = entry.owners.delete(owner) || changed;
			if (!entry.owners.size) this.#byPath.delete(key);
			if (changed) this.#changed(key);
		}
	}

	get(path: string): CodeDiagnostic[] {
		return [...(this.#byPath.get(pathKey(path))?.owners.values() ?? [])].flat();
	}

	all(): { path: string; items: CodeDiagnostic[] }[] {
		return [...this.#byPath.values()].map((e) => ({ path: e.path, items: [...e.owners.values()].flat() }));
	}

	counts(): { errors: number; warnings: number } {
		let errors = 0;
		let warnings = 0;
		for (const { items } of this.all())
			for (const d of items) {
				if (d.severity === 0) errors++;
				else if (d.severity === 1) warnings++;
			}
		return { errors, warnings };
	}

	subscribe(listener: (key: string) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#changed(key: string) {
		this.version++;
		for (const l of this.#listeners) l(key);
	}
}

export const diagnostics = new DiagnosticStore();

// ---- decorations (from extensions such as indentation colorizers) --------------------------------

export interface DecorationStyleData {
	isWholeLine?: boolean;
	css: Record<string, string>;
	before?: { contentText?: string; css: Record<string, string> };
	after?: { contentText?: string; css: Record<string, string> };
}

/** A decorated range with its own text or look, over those of its type. */
export interface DecoratedRange {
	range: CodeRange;
	style?: DecorationStyleData;
	/** Safe HTML shown when pointing at it. */
	hover?: () => string;
}

/** What is drawn for one range: its own parts win over its type's. */
export function decorationFor(type: DecorationStyleData, own?: DecorationStyleData): DecorationStyleData {
	if (!own) return type;
	const part = (a?: DecorationStyleData['before'], b?: DecorationStyleData['before']) => (a || b ? { contentText: b?.contentText ?? a?.contentText, css: { ...a?.css, ...b?.css } } : undefined);
	return { isWholeLine: type.isWholeLine || own.isWholeLine, css: { ...type.css, ...own.css }, before: part(type.before, own.before), after: part(type.after, own.after) };
}

class DecorationStore {
	#types = new Map<string, DecorationStyleData>();
	#ranges = new Map<string, Map<string, (CodeRange | DecoratedRange)[]>>();
	#listeners = new Set<(key: string | undefined) => void>();

	setType(key: string, style: DecorationStyleData | null) {
		if (style) this.#types.set(key, style);
		else {
			this.#types.delete(key);
			for (const map of this.#ranges.values()) map.delete(key);
		}
		for (const l of this.#listeners) l(undefined);
	}

	set(path: string, key: string, ranges: (CodeRange | DecoratedRange)[]) {
		const k = pathKey(path);
		let map = this.#ranges.get(k);
		if (!map) this.#ranges.set(k, (map = new Map()));
		if (ranges.length) map.set(key, ranges);
		else map.delete(key);
		for (const l of this.#listeners) l(k);
	}

	clearPrefix(prefix: string) {
		for (const key of [...this.#types.keys()]) if (key.startsWith(prefix)) this.#types.delete(key);
		for (const map of this.#ranges.values()) for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
		for (const l of this.#listeners) l(undefined);
	}

	of(path: string): { style: DecorationStyleData; ranges: (CodeRange | DecoratedRange)[] }[] {
		const map = this.#ranges.get(pathKey(path));
		if (!map) return [];
		return [...map].flatMap(([key, ranges]) => {
			const style = this.#types.get(key);
			return style ? [{ style, ranges }] : [];
		});
	}

	subscribe(listener: (key: string | undefined) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}
}

export const decorations = new DecorationStore();

// ---- positions ---------------------------------------------------------------------------------

export function offsetOf(doc: Text, line: number, character: number): number {
	if (line < 0) return 0;
	if (line >= doc.lines) return doc.length;
	const l = doc.line(line + 1);
	return Math.min(l.from + Math.max(0, character), l.to);
}

export function positionOf(doc: Text, offset: number): CodePosition {
	const line = doc.lineAt(Math.max(0, Math.min(offset, doc.length)));
	return [line.number - 1, offset - line.from];
}

export function rangeOffsets(doc: Text, range: CodeRange): { from: number; to: number } {
	const from = offsetOf(doc, range[0], range[1]);
	const to = offsetOf(doc, range[2], range[3]);
	return { from: Math.min(from, to), to: Math.max(from, to) };
}

/** Shows the fixes at a position (set by the editor's commands). */
export const quickFix: { run?: (position: number) => void } = {};

/** Shows the answers of language features (features.svelte.ts) in the code editor. */
import { basename, dirname } from '#lib/core/paths/paths.ts';
import { snippet, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { setDiagnostics, type Diagnostic as LintDiagnostic } from '@codemirror/lint';
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { closeHoverTooltips, Decoration, EditorView, hoverTooltip, repositionTooltips, showTooltip, ViewPlugin, WidgetType, type DecorationSet, type Tooltip, type ViewUpdate } from '@codemirror/view';
import { annotations } from './annotations';
import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import { pathKey, providersFor, askAll, diagnostics, decorationFor, decorations, positionOf, rangeOffsets, quickFix, type CodeRange, type CodeEdit, type LanguageFeatureProvider, type DecoratedRange } from './features.svelte';

// ---- editor extension ---------------------------------------------------------------------------

/** VS Code completion kinds as CodeMirror's icon types. */
const COMPLETION_TYPE: Record<number, string> = {
	0: 'text',
	1: 'method',
	2: 'function',
	3: 'function',
	4: 'property',
	5: 'variable',
	6: 'class',
	7: 'interface',
	8: 'namespace',
	9: 'property',
	10: 'constant',
	11: 'constant',
	12: 'enum',
	13: 'keyword',
	14: 'text',
	15: 'constant',
	16: 'text',
	17: 'variable',
	18: 'namespace',
	19: 'enum',
	20: 'constant',
	21: 'class',
	22: 'property',
	23: 'keyword',
	24: 'type'
};

function htmlNode(html: string, className: string): HTMLElement {
	const node = document.createElement('div');
	node.className = className;
	node.innerHTML = html;
	return node;
}

/**
 * VS Code snippet syntax for CodeMirror's `snippet()`. Tab stops keep their
 * numbers, choices become their first option, and text inside a tab stop is
 * plain. `variables` fills in names such as TM_SELECTED_TEXT.
 */
export function toCodeMirrorSnippet(text: string, variables: Readonly<Record<string, string>> = {}): string {
	let at = 0;
	const defaults = new Map<string, string>();
	/** Reads up to an unescaped "}" (inside a tab stop) or the end, as plain text or as a template. */
	const read = (nested: boolean): string => {
		let out = '';
		// CodeMirror knows only "\{" and "\}": a backslash before anything else is just a backslash.
		const literal = (s: string) => (out += s.replace(/[{}]/g, (brace) => (nested ? '' : `\\${brace}`)));
		while (at < text.length) {
			const c = text[at]!;
			if (nested && c === '}') break;
			if (c === '\\' && /[\\$}]/.test(text[at + 1] ?? '')) {
				literal(text[at + 1]!);
				at += 2;
				continue;
			}
			const simple = /^\$(?:(\d+)|([A-Za-z_]\w*))/.exec(text.slice(at, at + 60));
			const open = simple ? null : /^\$\{(?:(\d+)|([A-Za-z_]\w*))/.exec(text.slice(at, at + 60));
			if (!simple && !open) {
				literal(c);
				at++;
				continue;
			}
			const [whole, number, name] = (simple ?? open)!;
			at += whole.length;
			let inner = '';
			if (open) {
				const kind = text[at];
				if (kind === ':') {
					at++;
					inner = read(true);
				} else if (kind === '|') {
					const end = text.indexOf('|}', at + 1);
					inner = text.slice(at + 1, end < 0 ? text.length : end).split(/(?<!\\),/)[0]!.replace(/\\([,|\\])/g, '$1').replace(/[{}]/g, '');
					at = end < 0 ? text.length : end + 1;
				} else if (kind === '/') {
					// A change by a regular expression: only the tab stop itself is kept.
					while (at < text.length && text[at] !== '}') at += text[at] === '\\' ? 2 : 1;
				}
				if (text[at] === '}') at++;
			}
			if (number !== undefined && inner && !defaults.has(number)) defaults.set(number, inner);
			if (number !== undefined) out += nested ? inner : `\${${number}${inner ? `:${inner}` : ''}}`;
			else literal(variables[name!] ?? inner);
		}
		return out;
	};
	// Every place of a tab stop starts with its text. A "${" from the text itself cannot be here: its brace is escaped.
	return read(false).replace(/\$\{(\d+)\}/g, (whole, number: string) => (defaults.has(number) ? `\${${number}:${defaults.get(number)}}` : whole));
}

/** What VS Code's snippet variables stand for right now. */
export function snippetVariables(view: EditorView, path = ''): Record<string, string> {
	const { state } = view;
	const line = state.doc.lineAt(state.selection.main.head);
	const now = new Date();
	const two = (n: number) => String(n).padStart(2, '0');
	const file = basename(path);
	return {
		TM_SELECTED_TEXT: state.sliceDoc(state.selection.main.from, state.selection.main.to),
		TM_CURRENT_LINE: line.text,
		TM_LINE_INDEX: String(line.number - 1),
		TM_LINE_NUMBER: String(line.number),
		TM_FILENAME: file,
		TM_FILENAME_BASE: file.replace(/\.[^.]+$/, ''),
		TM_FILEPATH: path,
		TM_DIRECTORY: dirname(path),
		CURRENT_YEAR: String(now.getFullYear()),
		CURRENT_YEAR_SHORT: String(now.getFullYear()).slice(-2),
		CURRENT_MONTH: two(now.getMonth() + 1),
		CURRENT_DATE: two(now.getDate()),
		CURRENT_HOUR: two(now.getHours()),
		CURRENT_MINUTE: two(now.getMinutes()),
		CURRENT_SECOND: two(now.getSeconds()),
		UUID: crypto.randomUUID()
	};
}

/** Puts a snippet in place of the selection. */
export function insertSnippet(view: EditorView, body: string, path?: string): void {
	const { from, to } = view.state.selection.main;
	snippet(toCodeMirrorSnippet(body, snippetVariables(view, path)))(view, null, from, to);
	view.focus();
}

function applyEdits(view: EditorView, edits: CodeEdit[]) {
	const doc = view.state.doc;
	const changes = edits.map((e) => ({ ...rangeOffsets(doc, e.range), insert: e.newText }));
	if (changes.length) view.dispatch({ changes, userEvent: 'input.complete' });
}

function completionSource(getPath: () => string | undefined) {
	return async (context: CompletionContext): Promise<CompletionResult | null> => {
		const path = getPath();
		const list = providersFor(path).filter((p) => p.completion);
		if (!path || !list.length) return null;
		const before = context.state.sliceDoc(Math.max(0, context.pos - 1), context.pos);
		const triggers = new Set(list.flatMap((p) => p.completionTriggers?.() ?? []));
		const word = context.matchBefore(/[\w$@-]+$/);
		const trigger = !word && triggers.has(before) ? before : undefined;
		if (!context.explicit && !word && !trigger) return null;
		const position = positionOf(context.state.doc, context.pos);
		const results = await askAll(path, (p) => p.completion?.(path, position, trigger).then((r) => (r ? { ...r, provider: p } : null)));
		if (context.aborted || !results.length) return null;
		const doc = context.state.doc;
		let from = word ? word.from : context.pos;
		const options: Completion[] = [];
		let incomplete = false;
		for (const result of results) {
			if (result.incomplete) incomplete = true;
			const provider = result.provider;
			for (const item of result.items) {
				const range = item.range ? rangeOffsets(doc, item.range) : undefined;
				if (range && range.from < from && range.to >= context.pos - 1) from = range.from;
				const additional = item.additionalEdits;
				options.push({
					label: item.filterText && item.filterText !== item.label ? item.label : item.label,
					displayLabel: item.label,
					detail: item.detail,
					type: COMPLETION_TYPE[item.kind ?? 0] ?? 'text',
					boost: item.preselect ? 50 : item.sortText ? -Math.min(40, Math.floor(item.sortText.charCodeAt(0) / 4) - 10) : 0,
					info: async () => {
						let documentation = item.documentation;
						let detail = item.detail;
						if (!documentation && item.resolve) {
							const resolved = await item.resolve().catch(() => null);
							documentation = resolved?.documentation ?? documentation;
							detail = resolved?.detail ?? detail;
							if (resolved?.additionalEdits?.length && !item.additionalEdits?.length) item.additionalEdits = resolved.additionalEdits;
						}
						const markdown = [detail && detail !== item.detail ? `\`\`\`\n${detail}\n\`\`\`` : '', documentation ?? ''].filter(Boolean).join('\n\n');
						return markdown ? htmlNode(provider.renderMarkdown(markdown), 'cc-lsp-info') : null;
					},
					apply: (view, _completion, applyFrom, applyTo) => {
						const extra = item.additionalEdits ?? additional;
						const target = range && range.from <= applyFrom ? { from: range.from, to: Math.max(applyTo, Math.min(range.to, view.state.doc.length)) } : { from: applyFrom, to: applyTo };
						if (extra?.length) {
							// Imports and the like first; the completion's own place moves with them.
							const changes = view.state.changes(extra.map((e) => ({ ...rangeOffsets(view.state.doc, e.range), insert: e.newText })));
							view.dispatch({ changes, userEvent: 'input.complete' });
							target.from = changes.mapPos(target.from, 1);
							target.to = changes.mapPos(target.to, 1);
						}
						if (item.after) queueMicrotask(item.after);
						if (item.snippet) snippet(toCodeMirrorSnippet(item.insertText, snippetVariables(view, path)))(view, null as unknown as Completion, target.from, target.to);
						else view.dispatch({ changes: { from: target.from, to: target.to, insert: item.insertText }, selection: { anchor: target.from + item.insertText.length }, userEvent: 'input.complete' });
					}
				});
			}
		}
		return { from, options, validFor: incomplete ? undefined : /^[\w$@-]*$/, filter: true };
	};
}

/** Links in text of providers: their own (commands) go to them, web links to the browser. */
function followLinks(dom: HTMLElement, list: LanguageFeatureProvider[]): HTMLElement {
	dom.addEventListener('click', (event) => {
		const link = (event.target as Element).closest('a');
		const href = link?.getAttribute('href');
		if (!href) return;
		event.preventDefault();
		if (!list.some((p) => p.followLink?.(href)) && /^https?:/i.test(href)) void import('#lib/app/native.ts').then((n) => n.openExternalUrl(href));
	});
	return dom;
}

/** An answer that takes longer than this is waited for in sight. */
const SLOW_HOVER = 700;
const wait = (ms: number) => new Promise<undefined>((resolve) => setTimeout(resolve, ms, undefined));

function hoverSource(getPath: () => string | undefined) {
	return hoverTooltip(
		async (view, pos) => {
			const path = getPath();
			const list = providersFor(path);
			if (!path || !list.length) return null;
			const answer = askAll(path, (p) => p.hover?.(path, positionOf(view.state.doc, pos)).then((r) => (r ? { r, p } : null)));
			// Decorated text can say something too, and so can the line its text stands on.
			const decorated = decorations
				.of(path)
				.flatMap((d) => d.ranges)
				.filter((d): d is DecoratedRange => !Array.isArray(d) && !!d.hover)
				.filter((d) => {
					const { from, to } = rangeOffsets(view.state.doc, d.range);
					return from <= pos && pos <= to;
				});
			const htmlOf = (results: Awaited<typeof answer>) => [...results.map(({ r, p }) => r.markdown.map((m) => p.renderMarkdown(m)).join('<hr>')), ...decorated.map((d) => d.hover!())].join('<hr>');
			const word = view.state.wordAt(pos);
			const results = await Promise.race([answer, wait(SLOW_HOVER)]);
			if (!results) {
				// A server that is still starting can take minutes: without a word it looks broken.
				if (!word && !decorated.length) return null;
				return {
					pos: word?.from ?? pos,
					end: word?.to ?? pos,
					above: true,
					create: () => {
						const dom = followLinks(htmlNode([htmlOf([]), '<em>Waiting for the extension…</em>'].filter(Boolean).join('<hr>'), 'cc-lsp-hover'), list);
						const fill = (html: string) => {
							dom.innerHTML = html;
							repositionTooltips(view);
						};
						const busy = setTimeout(() => dom.isConnected && fill([htmlOf([]), '<em>The extension is still busy. It may be going through the open folder, which takes long when that is a big one.</em>'].filter(Boolean).join('<hr>')), 5000);
						void answer.then((late) => {
							clearTimeout(busy);
							if (!dom.isConnected) return;
							const html = htmlOf(late);
							if (html) fill(html);
							else view.dispatch({ effects: closeHoverTooltips });
						});
						return { dom, destroy: () => clearTimeout(busy) };
					}
				} satisfies Tooltip;
			}
			if (!results.length && !decorated.length) return null;
			const range = results.find((x) => x.r.range)?.r.range ?? (results.length ? undefined : decorated[0]!.range);
			const span = range ? rangeOffsets(view.state.doc, range) : { from: pos, to: pos };
			const html = htmlOf(results);
			return {
				pos: span.from,
				end: span.to,
				above: true,
				create: () => ({ dom: followLinks(htmlNode(html, 'cc-lsp-hover'), list) })
			} satisfies Tooltip;
		},
		{ hideOnChange: true, hoverTime: 350 }
	);
}

// Signature help: shown after "(" and ",", closed by ")" or Escape.
const setSignature = StateEffect.define<Tooltip | null>();
const signatureField = StateField.define<Tooltip | null>({
	create: () => null,
	update(value, tr) {
		for (const e of tr.effects) if (e.is(setSignature)) return e.value;
		if (!value) return value;
		if (tr.docChanged) return { ...value, pos: tr.changes.mapPos(value.pos) };
		return value;
	},
	provide: (f) => showTooltip.from(f)
});

function signaturePlugin(getPath: () => string | undefined) {
	return ViewPlugin.fromClass(
		class {
			#request = 0;
			constructor(readonly view: EditorView) {}
			update(update: ViewUpdate) {
				if (!update.docChanged) {
					if (update.selectionSet && update.state.field(signatureField)) {
						const head = update.state.selection.main.head;
						const tip = update.state.field(signatureField)!;
						if (update.state.doc.lineAt(head).number !== update.state.doc.lineAt(tip.pos).number || head < tip.pos) queueMicrotask(() => this.view.dispatch({ effects: setSignature.of(null) }));
					}
					return;
				}
				let typed = '';
				update.changes.iterChanges((_a, _b, _c, _d, inserted) => (typed = inserted.toString()));
				const path = getPath();
				const list = providersFor(path).filter((p) => p.signatureHelp);
				if (!path || !list.length) return;
				const triggers = new Set(['(', ',', ...list.flatMap((p) => p.signatureTriggers?.() ?? [])]);
				const last = typed.slice(-1);
				if (last === ')') {
					queueMicrotask(() => this.view.dispatch({ effects: setSignature.of(null) }));
					return;
				}
				if (!triggers.has(last) && !update.state.field(signatureField)) return;
				const pos = update.state.selection.main.head;
				const request = ++this.#request;
				void askAll(path, (p) => p.signatureHelp?.(path, positionOf(update.state.doc, pos), triggers.has(last) ? last : undefined).then((s) => (s ? { s, p } : null))).then((results) => {
					if (request !== this.#request) return;
					const found = results[0];
					if (!found) {
						this.view.dispatch({ effects: setSignature.of(null) });
						return;
					}
					const { s, p } = found;
					const param = s.parameters[s.activeParameter];
					let label = escapeHtml(s.label);
					if (param) {
						const [a, b] = typeof param.label === 'string' ? [s.label.indexOf(param.label), s.label.indexOf(param.label) + param.label.length] : param.label;
						if (a >= 0) label = `${escapeHtml(s.label.slice(0, a))}<strong>${escapeHtml(s.label.slice(a, b))}</strong>${escapeHtml(s.label.slice(b))}`;
					}
					const docs = [param?.documentation, s.documentation].filter(Boolean).map((m) => p.renderMarkdown(m!)).join('<hr>');
					const html = `<code class="cc-lsp-signature-label">${label}</code>${docs ? `<div class="cc-lsp-signature-docs">${docs}</div>` : ''}`;
					this.view.dispatch({ effects: setSignature.of({ pos, above: true, create: () => ({ dom: htmlNode(html, 'cc-lsp-hover cc-lsp-signature') }) }) });
				});
			}
		}
	);
}

function escapeHtml(s: string): string {
	return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

// Problems and extension decorations follow their stores.
const setDecorations = StateEffect.define<DecorationSet>();
const decorationField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(value, tr) {
		for (const e of tr.effects) if (e.is(setDecorations)) return e.value;
		return tr.docChanged ? value.map(tr.changes) : value;
	},
	provide: (f) => EditorView.decorations.from(f)
});

/** Shows a hover beside text a decoration added, where the editor's own hovers do not reach. */
function hoverCard(anchor: HTMLElement, html: () => string, list: LanguageFeatureProvider[]): void {
	let card: HTMLElement | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const close = () => {
		card?.remove();
		card = undefined;
	};
	const leave = () => {
		clearTimeout(timer);
		timer = setTimeout(close, 200);
	};
	anchor.addEventListener('mouseenter', () => {
		clearTimeout(timer);
		if (card) return;
		timer = setTimeout(() => {
			const editor = anchor.closest('.cm-editor');
			const text = html();
			if (!editor || !anchor.isConnected || !text) return;
			card = followLinks(htmlNode(text, 'cc-lsp-hover cc-lsp-card cm-tooltip'), list);
			card.addEventListener('mouseenter', () => clearTimeout(timer));
			card.addEventListener('mouseleave', leave);
			editor.append(card);
			const at = anchor.getBoundingClientRect();
			const size = card.getBoundingClientRect();
			card.style.left = `${Math.max(4, Math.min(at.left, innerWidth - size.width - 4))}px`;
			card.style.top = `${at.top - size.height >= 4 ? at.top - size.height : Math.min(at.bottom, innerHeight - size.height - 4)}px`;
			editor.querySelector('.cm-scroller')?.addEventListener('scroll', close, { once: true });
		}, 250);
	});
	anchor.addEventListener('mouseleave', leave);
}

class TextWidget extends WidgetType {
	constructor(
		readonly text: string,
		readonly css: Record<string, string>,
		readonly hover?: () => string,
		readonly path = ''
	) {
		super();
	}
	override eq(other: TextWidget) {
		return !this.hover && !other.hover && other.text === this.text && JSON.stringify(other.css) === JSON.stringify(this.css);
	}
	toDOM() {
		const span = document.createElement('span');
		span.textContent = this.text;
		for (const [k, v] of Object.entries(this.css)) span.style.setProperty(k, v);
		if (this.hover) hoverCard(span, this.hover, providersFor(this.path));
		return span;
	}
}

const styleText = (css: Record<string, string>) =>
	Object.entries(css)
		.map(([k, v]) => `${k}: ${v}`)
		.join('; ');

function buildDecorations(state: EditorState, path: string): DecorationSet {
	const doc = state.doc;
	const items: { from: number; to: number; deco: Decoration }[] = [];
	for (const { style: type, ranges } of decorations.of(path)) {
		for (const item of ranges.slice(0, 20000)) {
			const own = Array.isArray(item) ? undefined : item;
			const style = decorationFor(type, own?.style);
			const css = styleText(style.css);
			const { from, to } = rangeOffsets(doc, own ? own.range : (item as CodeRange));
			if (style.isWholeLine) {
				for (let line = doc.lineAt(from).number; line <= doc.lineAt(to).number; line++) items.push({ from: doc.line(line).from, to: doc.line(line).from, deco: Decoration.line({ attributes: { style: css } }) });
			} else if (to > from && css) items.push({ from, to, deco: Decoration.mark({ attributes: { style: css } }) });
			if (style.before?.contentText) items.push({ from, to: from, deco: Decoration.widget({ widget: new TextWidget(style.before.contentText, style.before.css, own?.hover, path), side: -1 }) });
			if (style.after?.contentText) items.push({ from: to, to, deco: Decoration.widget({ widget: new TextWidget(style.after.contentText, style.after.css, own?.hover, path), side: 1 }) });
		}
	}
	items.sort((a, b) => a.from - b.from || (a.from === a.to ? -1 : 0) - (b.from === b.to ? -1 : 0));
	const builder = new RangeSetBuilder<Decoration>();
	for (const i of items) {
		try {
			builder.add(i.from, i.to, i.deco);
		} catch {
			// Out of order after clamping: skipped.
		}
	}
	return builder.finish();
}

const SEVERITY: LintDiagnostic['severity'][] = ['error', 'warning', 'info', 'hint'];

function lintDiagnostics(state: EditorState, path: string): LintDiagnostic[] {
	return diagnostics.get(path).map((d) => {
		const { from, to } = rangeOffsets(state.doc, d.range);
		const tags = d.tags ?? [];
		return {
			from,
			to: Math.max(to, Math.min(from + 1, state.doc.length)),
			severity: SEVERITY[d.severity] ?? 'info',
			message: d.message,
			source: [d.source, d.code].filter(Boolean).join(' ') || undefined,
			markClass: tags.includes(1) ? 'cc-lsp-unnecessary' : tags.includes(2) ? 'cc-lsp-deprecated' : undefined,
			actions: quickFix.run ? [{ name: 'Quick Fix…', apply: (_view: EditorView, at: number) => quickFix.run?.(at) }] : undefined
		};
	});
}

function storePlugin(getPath: () => string | undefined) {
	return ViewPlugin.fromClass(
		class {
			#unsubscribe: (() => void)[] = [];
			#scheduled = false;
			constructor(readonly view: EditorView) {
				const schedule = (key: string | undefined) => {
					const path = getPath();
					if (!path || (key && key !== pathKey(path)) || this.#scheduled) return;
					this.#scheduled = true;
					requestAnimationFrame(() => {
						this.#scheduled = false;
						this.sync();
					});
				};
				this.#unsubscribe.push(diagnostics.subscribe(schedule), decorations.subscribe(schedule));
				queueMicrotask(() => this.sync());
			}
			sync() {
				const path = getPath();
				if (!path) return;
				const state = this.view.state;
				this.view.dispatch(setDiagnostics(state, lintDiagnostics(state, path)), { effects: setDecorations.of(buildDecorations(state, path)) });
			}
			destroy() {
				for (const u of this.#unsubscribe) u();
			}
		}
	);
}

const theme = EditorView.baseTheme({
	'.cc-lsp-hover': { maxWidth: '640px', maxHeight: '360px', overflow: 'auto', padding: '6px 10px', fontSize: '12px', lineHeight: 1.5 },
	'.cc-lsp-card': { position: 'fixed', zIndex: 300 },
	'.cc-lsp-hover a': { color: 'var(--cc-syntax-link)', cursor: 'pointer' },
	'.cc-lsp-hover p': { margin: '4px 0' },
	'.cc-lsp-hover pre': { margin: '4px 0', whiteSpace: 'pre-wrap', fontFamily: 'var(--cc-font-mono, monospace)' },
	'.cc-lsp-hover hr': { border: 'none', borderTop: '1px solid var(--cc-border)', margin: '6px 0' },
	'.cc-lsp-info': { maxWidth: '480px', maxHeight: '320px', overflow: 'auto', fontSize: '12px' },
	'.cc-lsp-info pre': { whiteSpace: 'pre-wrap', margin: '2px 0' },
	'.cc-lsp-signature-label': { fontFamily: 'var(--cc-font-mono, monospace)' },
	'.cc-lsp-signature-label strong': { color: 'var(--cc-accent)' },
	'.cc-lsp-unnecessary': { opacity: 0.55, textDecoration: 'none !important', backgroundImage: 'none !important' },
	'.cc-lsp-deprecated': { textDecoration: 'line-through' }
});

// ---- editor activity (selections and focus), for providers that track the active editor ------

export interface EditorActivity {
	path: string;
	view: EditorView;
	/** The editor got focus or its selections moved. */
	kind: 'focus' | 'selection';
}

const activityListeners = new Set<(activity: EditorActivity) => void>();

export function onEditorActivity(listener: (activity: EditorActivity) => void): Disposable {
	activityListeners.add(listener);
	return toDisposable(() => activityListeners.delete(listener));
}

function activityPlugin(getPath: () => string | undefined) {
	return ViewPlugin.fromClass(
		class {
			#timer: ReturnType<typeof setTimeout> | undefined;
			constructor(readonly view: EditorView) {}
			update(update: ViewUpdate) {
				const kind = update.focusChanged && update.view.hasFocus ? 'focus' : update.selectionSet ? 'selection' : undefined;
				if (!kind || !activityListeners.size) return;
				clearTimeout(this.#timer);
				this.#timer = setTimeout(() => {
					const path = getPath();
					if (path) for (const l of activityListeners) l({ path, view: this.view, kind });
				}, kind === 'focus' ? 0 : 60);
			}
			destroy() {
				clearTimeout(this.#timer);
			}
		}
	);
}

/** Hover, completion, signature help, problems and decorations for one editor. */
export function languageFeatures(getPath: () => string | undefined): Extension {
	// One source for the life of the editor: CodeMirror drops the answer of a source it no longer knows.
	const completion = [{ autocomplete: completionSource(getPath) }];
	return [
		hoverSource(getPath),
		signatureField,
		signaturePlugin(getPath),
		decorationField,
		storePlugin(getPath),
		annotations(getPath),
		activityPlugin(getPath),
		EditorState.languageData.of(() => completion),
		theme,
		EditorView.domEventHandlers({
			keydown(event, view) {
				if (event.key === 'Escape' && view.state.field(signatureField, false)) {
					view.dispatch({ effects: setSignature.of(null) });
					return false;
				}
				return false;
			}
		})
	];
}

export { applyEdits as applyEditsToView };

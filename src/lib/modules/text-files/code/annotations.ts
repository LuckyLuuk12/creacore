/**
 * What language providers draw into the text: lenses above lines, hints
 * inside them, links, colors by meaning, and the other places of the word
 * at the cursor. Asked for a moment after typing stops, and again when a
 * provider says it has something new.
 */
import { foldService } from '@codemirror/language';
import { RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { askAll, onProvidersChanged, positionOf, providersFor, rangeOffsets, type CodeColor, type CodeHint, type CodeLens, type CodeLink, type CodeRange, type CodeTokens } from './features.svelte';

type Layer = 'lenses' | 'hints' | 'links' | 'tokens' | 'highlights' | 'colors';

const setLayer = StateEffect.define<{ layer: Layer; value: DecorationSet }>();

/** One set of decorations per layer; they move with the text until the next answer. */
function layerField(layer: Layer) {
	return StateField.define<DecorationSet>({
		create: () => Decoration.none,
		update(value, tr) {
			let next = tr.docChanged ? value.map(tr.changes) : value;
			for (const e of tr.effects) if (e.is(setLayer) && e.value.layer === layer) next = e.value.value;
			return next;
		},
		provide: (f) => EditorView.decorations.from(f)
	});
}

const LAYERS: Layer[] = ['lenses', 'hints', 'links', 'tokens', 'highlights', 'colors'];
const fields = Object.fromEntries(LAYERS.map((l) => [l, layerField(l)])) as Record<Layer, ReturnType<typeof layerField>>;

// ---- folding ---------------------------------------------------------------------------------

interface Fold {
	from: number;
	to: number;
}
const setFolds = StateEffect.define<Fold[]>();
const foldField = StateField.define<Fold[]>({
	create: () => [],
	update(value, tr) {
		for (const e of tr.effects) if (e.is(setFolds)) return e.value;
		return tr.docChanged && value.length ? value.map((f) => ({ from: tr.changes.mapPos(f.from), to: tr.changes.mapPos(f.to) })) : value;
	}
});
const providedFolds = foldService.of((state, start, end) => state.field(foldField, false)?.find((f) => f.from >= start && f.from <= end && f.to > end) ?? null);

/** For the arrows beside the lines: whether what can be folded changed without the text. */
export const foldingChanged = (update: ViewUpdate) => update.startState.field(foldField, false) !== update.state.field(foldField, false);

function foldsOf(state: EditorState, lines: [number, number][]): Fold[] {
	const { doc } = state;
	return lines.flatMap(([first, last]) => (last > first && first >= 0 && last < doc.lines ? [{ from: doc.line(first + 1).to, to: doc.line(last + 1).to }] : []));
}

// ---- colors in the text ------------------------------------------------------------------------

class ColorWidget extends WidgetType {
	constructor(readonly color: CodeColor) {
		super();
	}
	override eq(other: ColorWidget) {
		return this === other;
	}
	toDOM(view: EditorView) {
		const swatch = document.createElement('input');
		swatch.type = 'color';
		swatch.className = 'cc-swatch';
		swatch.value = this.color.hex;
		swatch.disabled = view.state.readOnly;
		swatch.style.setProperty('--color', this.color.css);
		swatch.setAttribute('aria-label', 'Change the color');
		const { doc } = view.state;
		swatch.addEventListener('change', async () => {
			const edits = await this.color.change(swatch.value).catch(() => null);
			// The answer is about the text as it was.
			if (!edits?.length || view.state.doc !== doc || view.state.readOnly) return;
			view.dispatch({ changes: edits.map((e) => ({ ...rangeOffsets(doc, e.range), insert: e.newText })), userEvent: 'input' });
		});
		return swatch;
	}
	override ignoreEvent() {
		return true;
	}
}

/** "$(icon) text" without the icon, which CreaCore has no picture for. */
const plain = (text: string) => text.replace(/\$\([^)]*\)\s*/g, '').trim();

class LensWidget extends WidgetType {
	constructor(
		readonly lenses: CodeLens[],
		readonly indent: string
	) {
		super();
	}
	override eq(other: LensWidget) {
		// The commands behind equal texts change with every answer, so only empty ones may be kept.
		return this === other;
	}
	override get estimatedHeight() {
		return 18;
	}
	toDOM() {
		const line = document.createElement('div');
		line.className = 'cc-lens';
		const space = document.createElement('span');
		space.className = 'cc-lens-indent';
		space.textContent = this.indent;
		line.append(space);
		this.lenses.forEach((lens, i) => {
			if (i) line.append(' | ');
			const item = document.createElement(lens.run ? 'button' : 'span');
			item.textContent = plain(lens.title);
			if (lens.tooltip) item.title = lens.tooltip;
			if (lens.run) {
				(item as HTMLButtonElement).type = 'button';
				item.addEventListener('mousedown', (e) => e.preventDefault());
				item.addEventListener('click', () => lens.run!());
			}
			line.append(item);
		});
		return line;
	}
	override ignoreEvent() {
		return true;
	}
}

class HintWidget extends WidgetType {
	constructor(readonly hint: CodeHint) {
		super();
	}
	override eq(other: HintWidget) {
		return other.hint.label === this.hint.label && !!other.hint.before === !!this.hint.before && !!other.hint.after === !!this.hint.after;
	}
	toDOM() {
		const node = document.createElement('span');
		node.className = 'cc-inlay';
		node.textContent = this.hint.label;
		if (this.hint.before) node.style.marginLeft = '4px';
		if (this.hint.after) node.style.marginRight = '4px';
		return node;
	}
}

function lensSet(state: EditorState, lenses: CodeLens[]): DecorationSet {
	const byLine = new Map<number, CodeLens[]>();
	for (const lens of lenses) {
		const line = Math.max(1, Math.min(lens.range[0] + 1, state.doc.lines));
		byLine.set(line, [...(byLine.get(line) ?? []), lens]);
	}
	return Decoration.set(
		[...byLine]
			.sort(([a], [b]) => a - b)
			.map(([number, list]) => {
				const line = state.doc.line(number);
				return Decoration.widget({ widget: new LensWidget(list, /^\s*/.exec(line.text)![0]), block: true, side: -1 }).range(line.from);
			})
	);
}

function hintSet(state: EditorState, hints: CodeHint[]): DecorationSet {
	return Decoration.set(
		hints.map((h) => Decoration.widget({ widget: new HintWidget(h), side: 1 }).range(rangeOffsets(state.doc, [...h.position, ...h.position]).from)),
		true
	);
}

function markSet(state: EditorState, marks: { range: CodeRange; deco: Decoration }[]): DecorationSet {
	return Decoration.set(
		marks.flatMap(({ range, deco }) => {
			const { from, to } = rangeOffsets(state.doc, range);
			return to > from ? [deco.range(from, to)] : [];
		}),
		true
	);
}

/** Token types of VS Code and language servers, by the editor's own syntax colors. */
const TOKEN_COLORS: Record<string, string> = {
	namespace: 'type',
	class: 'type',
	enum: 'type',
	interface: 'type',
	struct: 'type',
	type: 'type',
	typeParameter: 'type',
	annotation: 'type',
	decorator: 'function',
	parameter: 'variable',
	variable: 'variable',
	property: 'property',
	enumMember: 'number',
	event: 'property',
	function: 'function',
	method: 'function',
	macro: 'function',
	keyword: 'keyword',
	modifier: 'keyword',
	comment: 'comment',
	string: 'string',
	regexp: 'string',
	number: 'number',
	boolean: 'number',
	operator: 'operator'
};

const tokenMarks = new Map<string, Decoration>();

export function tokenSet(state: EditorState, tokens: CodeTokens): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const { data, types, modifiers } = tokens;
	const flag = (name: string) => {
		const at = modifiers.indexOf(name);
		return at < 0 ? 0 : 1 << at;
	};
	const deprecated = flag('deprecated');
	let end = 0;
	for (let i = 0; i + 4 < data.length; i += 5) {
		const color = TOKEN_COLORS[types[data[i + 3]!] ?? ''];
		if (!color || data[i]! >= state.doc.lines) continue;
		const line = state.doc.line(data[i]! + 1);
		const from = line.from + data[i + 1]!;
		const to = Math.min(from + data[i + 2]!, line.to);
		// Tokens come in order and do not overlap; a server's slip is left out.
		if (from < end || to <= from) continue;
		const cls = `cc-token-${color}${data[i + 4]! & deprecated ? ' cc-lsp-deprecated' : ''}`;
		let mark = tokenMarks.get(cls);
		if (!mark) tokenMarks.set(cls, (mark = Decoration.mark({ class: cls })));
		builder.add(from, to, mark);
		end = to;
	}
	return builder.finish();
}

const highlightMark = Decoration.mark({ class: 'cc-occurrence' });

export function annotations(getPath: () => string | undefined): Extension {
	const links = new WeakMap<EditorView, CodeLink[]>();
	const plugin = ViewPlugin.fromClass(
		class {
			#text: ReturnType<typeof setTimeout> | undefined;
			#cursor: ReturnType<typeof setTimeout> | undefined;
			#asked = 0;
			#askedCursor = 0;
			#stop: () => void;
			constructor(readonly view: EditorView) {
				this.#stop = onProvidersChanged(() => this.#later(250));
				this.#later(400);
			}
			update(update: ViewUpdate) {
				if (update.docChanged) this.#later(600);
				if (update.docChanged || update.selectionSet) this.#move();
			}
			#later(delay: number) {
				clearTimeout(this.#text);
				this.#text = setTimeout(() => void this.#ask(), delay);
			}
			#show(layer: Layer, value: DecorationSet) {
				// Nothing before and nothing now: no transaction for it.
				if (!value.size && !this.view.state.field(fields[layer], false)?.size) return;
				this.view.dispatch({ effects: setLayer.of({ layer, value }) });
			}
			async #ask() {
				const path = getPath();
				if (!path) return;
				const mine = ++this.#asked;
				const { doc } = this.view.state;
				if (!providersFor(path).length) {
					for (const layer of LAYERS) this.#show(layer, Decoration.none);
					if (this.view.state.field(foldField).length) this.view.dispatch({ effects: setFolds.of([]) });
					return;
				}
				/** Asks for one layer and draws it, unless the text moved on in the meantime. */
				const layer = async <T>(name: Layer, ask: Parameters<typeof askAll<T[] | null>>[1], draw: (items: T[]) => DecorationSet) => {
					const found = (await askAll(path, ask)).flat() as T[];
					if (mine !== this.#asked || this.view.state.doc !== doc) return;
					this.#show(name, draw(found));
				};
				const all: CodeRange = [0, 0, doc.lines - 1, doc.line(doc.lines).length];
				const folds = async () => {
					const found = (await askAll(path, (p) => p.folds?.(path))).flat();
					if (mine !== this.#asked || this.view.state.doc !== doc) return;
					const next = foldsOf(this.view.state, found);
					if (next.length || this.view.state.field(foldField).length) this.view.dispatch({ effects: setFolds.of(next) });
				};
				await Promise.all([
					folds(),
					layer<CodeColor>('colors', (p) => p.colors?.(path), (c) => Decoration.set(c.slice(0, 2000).map((x) => Decoration.widget({ widget: new ColorWidget(x), side: -1 }).range(rangeOffsets(this.view.state.doc, x.range).from)), true)),
					layer<CodeLens>('lenses', (p) => p.lenses?.(path), (l) => lensSet(this.view.state, l)),
					layer<CodeHint>('hints', (p) => p.hints?.(path, all), (h) => hintSet(this.view.state, h)),
					layer<CodeLink>('links', (p) => p.links?.(path), (l) => {
						links.set(this.view, l);
						return markSet(this.view.state, l.map((x) => ({ range: x.range, deco: Decoration.mark({ class: 'cc-code-link', attributes: { title: `${x.tooltip ? `${x.tooltip}\n` : ''}Ctrl+click to open` } }) })));
					}),
					layer<CodeTokens>('tokens', (p) => p.tokens?.(path).then((t) => (t ? [t] : null)), (t) => (t[0] ? tokenSet(this.view.state, t[0]) : Decoration.none))
				]);
			}
			#move() {
				clearTimeout(this.#cursor);
				const mine = ++this.#askedCursor;
				this.#cursor = setTimeout(async () => {
					const path = getPath();
					const { state } = this.view;
					if (!path || !providersFor(path).some((p) => p.highlights)) return;
					const { main } = state.selection;
					const found = main.empty ? (await askAll(path, (p) => p.highlights?.(path, positionOf(state.doc, main.head)))).flat() : [];
					if (mine !== this.#askedCursor || this.view.state.doc !== state.doc) return;
					this.#show('highlights', markSet(this.view.state, (found as CodeRange[]).map((range) => ({ range, deco: highlightMark }))));
				}, 200);
			}
			destroy() {
				clearTimeout(this.#text);
				clearTimeout(this.#cursor);
				this.#stop();
				this.#asked = this.#askedCursor = -1;
			}
		}
	);
	return [
		...LAYERS.map((l) => fields[l]),
		foldField,
		providedFolds,
		plugin,
		EditorView.domEventHandlers({
			mousedown(event, view) {
				if (!(event.ctrlKey || event.metaKey) || !(event.target as Element).closest?.('.cc-code-link')) return false;
				const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
				const link = links.get(view)?.find((l) => {
					const { from, to } = rangeOffsets(view.state.doc, l.range);
					return pos !== null && from <= pos && pos <= to;
				});
				if (!link) return false;
				event.preventDefault();
				event.stopPropagation();
				link.open();
				return true;
			}
		}),
		EditorView.baseTheme({
			'.cc-lens': { fontSize: '0.85em', lineHeight: '18px', color: 'var(--cc-fg-subtle)', padding: '0 6px', whiteSpace: 'pre', overflow: 'hidden', textOverflow: 'ellipsis' },
			'.cc-lens-indent': { fontSize: 'calc(1em / 0.85)' },
			'.cc-lens button': { all: 'unset', cursor: 'pointer' },
			'.cc-lens button:hover, .cc-lens button:focus-visible': { color: 'var(--cc-accent)', textDecoration: 'underline' },
			'.cc-inlay': { fontSize: '0.85em', color: 'var(--cc-fg-muted)', background: 'var(--cc-bg-hover)', borderRadius: '3px', padding: '0 3px' },
			'.cc-swatch': { appearance: 'none', width: '0.8em', height: '0.8em', margin: '0 0.25em 0 0', padding: '0', border: '1px solid var(--cc-border-strong, var(--cc-border))', borderRadius: '2px', background: 'var(--color)', verticalAlign: 'baseline', cursor: 'pointer' },
			'.cc-swatch::-webkit-color-swatch-wrapper, .cc-swatch::-webkit-color-swatch': { display: 'none' },
			'.cc-code-link': { textDecoration: 'underline', textUnderlineOffset: '2px' },
			'.cc-occurrence': { background: 'var(--cc-editor-match)', borderRadius: '2px' },
			...Object.fromEntries([...new Set(Object.values(TOKEN_COLORS))].map((c) => [`.cc-token-${c}, .cc-token-${c} span`, { color: `var(--cc-syntax-${c}) !important` }]))
		})
	];
}

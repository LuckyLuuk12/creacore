import { t } from '#lib/i18n/index.ts';
import Hash from '@lucide/svelte/icons/hash';
import Braces from '@lucide/svelte/icons/braces';
import Box from '@lucide/svelte/icons/box';
import Type from '@lucide/svelte/icons/type';
import Variable from '@lucide/svelte/icons/variable';
import Heading from '@lucide/svelte/icons/heading';
import Diamond from '@lucide/svelte/icons/diamond';
import Package from '@lucide/svelte/icons/package';
import type { Component } from 'svelte';
import type { Application } from '#lib/app/application.svelte.ts';
import { readText, statPath, writeText } from '#lib/app/native-project.ts';
import type { ModuleContext } from '#lib/app/module.ts';
import type { AnySettingDefinition } from '#lib/core/settings/settings-service.ts';
import { dirname, join, samePath } from '#lib/core/paths/paths.ts';
import { escapeRegExp } from '#lib/core/text/escape-reg-exp.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import type { SymbolKind } from './navigation';
import { TextFileModel } from '../model.svelte';
import { activeCodeView, codeView } from './views';
import { askAll, diagnostics, offsetOf, quickFix, positionOf, providersFor, rangeOffsets, type CodeEdit, type CodeLocation, type CodeSymbol } from './features.svelte';
import type { EditorView } from '@codemirror/view';
import type { EditorSelection } from '@codemirror/state';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'editor.fontSize': number;
		'editor.tabSize': number;
		'editor.insertSpaces': boolean;
		'editor.detectIndentation': boolean;
		'editor.wordWrap': boolean;
		'editor.lineNumbers': boolean;
		'editor.highlightActiveLine': boolean;
		'editor.bracketMatching': boolean;
		'editor.autoClosingBrackets': boolean;
		'editor.folding': boolean;
		'editor.autocomplete': boolean;
		'editor.highlightSelectionMatches': boolean;
		'editor.touchBar': boolean;
	}
}

/** Loaded with the first use: the commands are there from the start, CodeMirror is not. */
const navigation = () => import('./navigation');

const C = 'Code Editor';
export const editorSettings: AnySettingDefinition[] = [
	{ key: 'editor.fontSize', title: 'Font Size', category: C, type: 'number', default: 13, min: 8, max: 32, step: 1 },
	{ key: 'editor.tabSize', title: 'Tab Size', description: 'Width of a tab, and the indent size when indenting with spaces.', category: C, type: 'number', default: 4, min: 1, max: 8, step: 1 },
	{ key: 'editor.insertSpaces', title: 'Indent with Spaces', category: C, type: 'boolean', default: false },
	{ key: 'editor.detectIndentation', title: 'Detect Indentation', description: 'Use the indentation the file already has (tabs or 2/4 spaces).', category: C, type: 'boolean', default: true },
	{ key: 'editor.wordWrap', title: 'Word Wrap', category: C, type: 'boolean', default: false },
	{ key: 'editor.lineNumbers', title: 'Line Numbers', category: C, type: 'boolean', default: true },
	{ key: 'editor.highlightActiveLine', title: 'Highlight Current Line', category: C, type: 'boolean', default: true },
	{ key: 'editor.bracketMatching', title: 'Bracket Matching', category: C, type: 'boolean', default: true },
	{ key: 'editor.autoClosingBrackets', title: 'Auto Close Brackets and Quotes', category: C, type: 'boolean', default: true },
	{ key: 'editor.folding', title: 'Code Folding', category: C, type: 'boolean', default: true },
	{ key: 'editor.autocomplete', title: 'Suggestions', description: 'Suggest words and keywords while typing.', category: C, type: 'boolean', default: true },
	{ key: 'editor.highlightSelectionMatches', title: 'Highlight Matches of the Selection', category: C, type: 'boolean', default: true },
	{ key: 'editor.touchBar', title: 'Text Buttons on Phones', description: 'Undo, redo, select, indent and move the cursor with buttons under the text.', category: C, type: 'boolean', default: true }
];

const KIND_ICONS: Record<SymbolKind, Component> = {
	function: Braces,
	class: Box,
	type: Type,
	variable: Variable,
	property: Diamond,
	heading: Heading,
	section: Hash,
	module: Package
};

/** Extensions tried when an import leaves them out. */
const IMPORT_EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.svelte', '.svelte.ts', '.json', '.vue', '.css', '.scss', '.md', '.rs', '.py'];

async function resolveImport(app: Application, from: string, spec: string): Promise<string | undefined> {
	let base: string;
	if (spec.startsWith('#lib/') || spec.startsWith('$lib/')) {
		const root = app.project.root;
		if (!root) return undefined;
		base = join(root, 'src', 'lib', ...spec.slice(5).split('/'));
	} else {
		base = join(dirname(from), ...spec.split('/'));
	}
	// TypeScript ESM code imports "./x.js" for "./x.ts".
	const stems = [base, base.replace(/\.js$/, '')];
	for (const stem of stems) {
		for (const ext of IMPORT_EXTENSIONS) {
			const entry = await statPath(stem + ext).catch(() => null);
			if (entry && !entry.isDir) return stem + ext;
		}
		for (const index of ['index.ts', 'index.js', 'mod.rs', '__init__.py', 'README.md']) {
			const entry = await statPath(join(stem, index)).catch(() => null);
			if (entry && !entry.isDir) return join(stem, index);
		}
	}
	return undefined;
}

/** The module a name is imported from: `import { a, b as c } from './x'`, `import d from './y'`. */
export function importSourceOf(text: string, name: string): string | undefined {
	const escaped = escapeRegExp(name);
	const re = /import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
	for (let m = re.exec(text); m; m = re.exec(text)) {
		const clause = m[1]!;
		if (new RegExp(`(^|[\\s,{])(?:\\w+\\s+as\\s+)?${escaped}(?=$|[\\s,}])`).test(clause)) return m[2];
	}
	return undefined;
}

/** The code view of a file once its editor has mounted. */
async function waitForView(app: Application, path: string) {
	for (let i = 0; i < 40; i++) {
		const view = activeCodeView(app);
		const document = app.editorArea.activeDocument;
		if (view && document?.resource && samePath(document.resource, path)) return view;
		await new Promise((r) => setTimeout(r, 25));
	}
	return undefined;
}

/**
 * Opens addresses that are no files (`jdt://…`, a class in a library), for
 * whoever can read them. Gives false for one it does not know.
 */
export const addressOpeners = new Set<(location: CodeLocation) => Promise<boolean>>();
const ADDRESS = /^[a-z][\w+.-]+:\/\//i;

/** Opens a file at a place (zero-based line and character). */
export async function openLocation(app: Application, location: CodeLocation): Promise<void> {
	if (ADDRESS.test(location.path)) {
		for (const open of addressOpeners) if (await open(location)) return;
		app.notifications.info('This place cannot be opened', location.path.split('?')[0]);
		return;
	}
	let view = activeCodeView(app);
	const current = app.editorArea.activeDocument?.resource;
	if (!view || !current || !samePath(current, location.path)) {
		await app.run('file.openPath', location.path);
		const document = app.editorArea.activeDocument;
		if (document?.resource && samePath(document.resource, location.path) && document.model instanceof TextFileModel) document.model.showSource = true;
		view = await waitForView(app, location.path);
	}
	if (!view) return;
	const { reveal } = await navigation();
	const { from, to } = rangeOffsets(view.state.doc, location.range);
	reveal(view, from, to);
}

const baseName = (path: string) => (ADDRESS.test(path) ? path.split(/[?#]/)[0]! : path).split(/[\\/]/).pop() ?? path;

function relative(app: Application, path: string): string {
	if (ADDRESS.test(path)) return path.split(/[?#]/)[0]!;
	const root = app.project.root;
	if (root && path.replace(/\\/g, '/').toLowerCase().startsWith(`${root.replace(/\\/g, '/').toLowerCase().replace(/\/$/, '')}/`)) return path.slice(root.replace(/[\\/]$/, '').length + 1);
	return path;
}

/** Text of one line of a file, from its open editor or the disk. */
async function lineTexts(app: Application, locations: CodeLocation[]): Promise<Map<CodeLocation, string>> {
	const out = new Map<CodeLocation, string>();
	const byFile = new Map<string, CodeLocation[]>();
	for (const l of locations) byFile.set(l.path, [...(byFile.get(l.path) ?? []), l]);
	await Promise.all(
		[...byFile].slice(0, 60).map(async ([path, list]) => {
			const open = app.documents.all().find((d) => d.resource && samePath(d.resource, path));
			let text = (open?.model as { text?: unknown } | undefined)?.text;
			if (typeof text !== 'string' && !ADDRESS.test(path)) text = await readText(path).catch(() => undefined);
			if (typeof text !== 'string') return;
			const lines = text.split(/\r?\n/);
			for (const l of list) out.set(l, (lines[l.range[0]] ?? '').trim().slice(0, 160));
		})
	);
	return out;
}

/** One location opens directly; several are offered in a list. */
export async function showLocations(app: Application, locations: CodeLocation[], title: string, empty: string): Promise<void> {
	if (!locations.length) {
		app.notifications.info(empty);
		return;
	}
	if (locations.length === 1) {
		await openLocation(app, locations[0]!);
		return;
	}
	const texts = await lineTexts(app, locations);
	const picked = await app.quickInput.show({
		placeholder: `${title} (${locations.length})`,
		matchOnDescription: true,
		keepOrder: true,
		items: firstOfGroup(
			locations.map((l, i) => ({
				id: String(i),
				label: texts.get(l) || `${baseName(l.path)}:${l.range[0] + 1}`,
				description: `${relative(app, l.path)}:${l.range[0] + 1}`,
				group: relative(app, l.path)
			}))
		)
	});
	if (picked) await openLocation(app, locations[Number(picked.id)]!);
}

/** Applies edits to open editors (one undo step each) and to files that are not open. */
export async function applyCodeEdits(app: Application, edits: CodeEdit[], fallbackPath?: string): Promise<boolean> {
	const byFile = new Map<string, CodeEdit[]>();
	for (const e of edits) {
		const path = e.path || fallbackPath;
		if (!path) continue;
		byFile.set(path, [...(byFile.get(path) ?? []), e]);
	}
	for (const [path, list] of byFile) {
		const view = viewOfPath(app, path);
		if (view) {
			const changes = list.map((e) => ({ ...rangeOffsets(view.state.doc, e.range), insert: e.newText }));
			view.dispatch({ changes, userEvent: 'input' });
			continue;
		}
		// Open without an editor view (a tab in the background): the model changes, the disk on saving.
		const open = app.documents.all().find((d) => d.resource && samePath(d.resource, path) && typeof (d.model as { text?: unknown }).text === 'string' && (d.model as { loaded?: boolean }).loaded !== false);
		const text = open ? (open.model as { text: string }).text : await readText(path).catch(() => undefined);
		if (typeof text !== 'string') return false;
		const eol = text.includes('\r\n') ? '\r\n' : '\n';
		const lines = text.split(/\r?\n/);
		const starts: number[] = [];
		let at = 0;
		for (const line of lines) {
			starts.push(at);
			at += line.length + 1;
		}
		const lf = lines.join('\n');
		const offset = (line: number, ch: number) => (line >= lines.length ? lf.length : starts[line]! + Math.min(ch, lines[line]!.length));
		const sorted = list.map((e) => ({ from: offset(e.range[0], e.range[1]), to: offset(e.range[2], e.range[3]), text: e.newText })).sort((a, b) => b.from - a.from);
		let out = lf;
		for (const e of sorted) out = out.slice(0, e.from) + e.text.replace(/\r\n/g, '\n') + out.slice(e.to);
		const result = eol === '\n' ? out : out.replace(/\n/g, eol);
		if (open) {
			(open.model as { text: string }).text = result;
			open.dirty = true;
			app.documents.notifyContentChanged(open);
		} else await writeText(path, result);
	}
	return true;
}

function viewOfPath(app: Application, path: string): EditorView | undefined {
	for (const viewId of app.editorArea.viewIds) {
		const doc = app.editorArea.documentOfView(viewId);
		if (doc?.resource && samePath(doc.resource, path)) {
			const view = codeView(viewId);
			if (view) return view;
		}
	}
	return undefined;
}

/** The editor and file a command acts on. */
function targetOf(app: Application, viewId?: unknown, position?: unknown) {
	const id = typeof viewId === 'string' ? viewId : (app.editorArea.activeViewId ?? '');
	const view = typeof viewId === 'string' ? codeView(viewId) : activeCodeView(app);
	const path = app.editorArea.documentOfView(id)?.resource;
	if (!view) return undefined;
	const pos = typeof position === 'number' ? position : view.state.selection.main.head;
	return { view, path, pos, position: positionOf(view.state.doc, pos) };
}

/** Selections before each Expand Selection, for Shrink Selection. */
const expanded = new WeakMap<EditorView, { now: EditorSelection; before: EditorSelection[] }>();

/** Selects what is around the selection: by a language extension's rules, else by the syntax. */
async function expandSelection(app: Application): Promise<void> {
	const t = targetOf(app);
	if (!t) return;
	const { view } = t;
	const { state } = view;
	const { from, to } = state.selection.main;
	const steps = t.path ? (await askAll(t.path, (p) => p.enclosing?.(t.path!, [...positionOf(state.doc, from), ...positionOf(state.doc, to)]))).flat() : [];
	if (view.state !== state) return;
	const wider = steps.map((r) => rangeOffsets(state.doc, r)).find((r) => r.from <= from && r.to >= to && (r.from < from || r.to > to));
	if (wider) view.dispatch({ selection: { anchor: wider.from, head: wider.to } });
	else (await import('@codemirror/commands')).selectParentSyntax(view);
	if (view.state.selection.eq(state.selection)) return;
	const known = expanded.get(view);
	const before = known?.now.eq(state.selection) ? known.before : [];
	expanded.set(view, { now: view.state.selection, before: [...before, state.selection] });
}

function shrinkSelection(app: Application): void {
	const view = activeCodeView(app);
	const known = view && expanded.get(view);
	const last = known?.now.eq(view!.state.selection) ? known.before.pop() : undefined;
	if (!view || !known || !last) return;
	view.dispatch({ selection: last });
	known.now = last;
}

/** Copies (or cuts) the selected text; without a selection the whole line, as the keys do. */
async function clip(app: Application, cut: boolean): Promise<void> {
	const view = activeCodeView(app);
	if (!view) return;
	const { state } = view;
	const chosen = state.selection.ranges.filter((r) => !r.empty);
	const line = state.doc.lineAt(state.selection.main.head);
	const ranges = chosen.length ? chosen.map((r) => ({ from: r.from, to: r.to })) : [{ from: line.from, to: Math.min(line.to + 1, state.doc.length) }];
	await navigator.clipboard.writeText(ranges.map((r) => state.sliceDoc(r.from, r.to)).join(chosen.length ? '\n' : ''));
	if (cut && !state.readOnly) view.dispatch({ changes: ranges, userEvent: 'delete.cut' });
	view.focus();
}

/** Offers what extensions can do with the selection, or with the problem at the cursor. */
async function codeActions(app: Application, viewId?: unknown, position?: unknown, only?: string): Promise<void> {
	const t = targetOf(app, viewId, position);
	if (!t?.path) return;
	const { path, view } = t;
	const { main } = view.state.selection;
	let range: CodeLocation['range'] = typeof position === 'number' || main.empty ? [...t.position, ...t.position] : [...positionOf(view.state.doc, main.from), ...positionOf(view.state.doc, main.to)];
	if (only?.startsWith('source')) range = [0, 0, ...positionOf(view.state.doc, view.state.doc.length)];
	else if (range[0] === range[2] && range[1] === range[3]) {
		// A problem elsewhere on the line is what is meant when none is at the cursor.
		const onLine = diagnostics.get(path).filter((d) => d.range[0] <= range[0] && range[0] <= d.range[2]);
		const here = onLine.some((d) => { const o = rangeOffsets(view.state.doc, d.range); return o.from <= t.pos && t.pos <= o.to; });
		if (!here && onLine[0]) range = onLine[0].range;
	}
	const actions = (await askAll(path, (p) => p.codeActions?.(path, range, only))).flat();
	const usable = actions.filter((a) => !a.disabled);
	if (!usable.length) {
		app.notifications.info(only ? 'Nothing to do here' : 'No fixes here');
		return;
	}
	const order = (a: (typeof usable)[number]) => (a.kind?.startsWith('quickfix') ? 0 : a.kind?.startsWith('refactor') ? 1 : a.kind?.startsWith('source') ? 2 : 0) - (a.preferred ? 0.5 : 0);
	const sorted = [...usable].sort((a, b) => order(a) - order(b));
	const group = (kind?: string) => (kind?.startsWith('refactor') ? 'Refactor' : kind?.startsWith('source') ? 'Whole file' : 'Fixes');
	if (only?.startsWith('source') && sorted.length === 1) return void (await sorted[0]!.run());
	const picked = await app.quickInput.show({ placeholder: only ? 'What to do' : 'Fix or change', keepOrder: true, items: firstOfGroup(sorted.map((a, i) => ({ id: String(i), label: a.title, group: group(a.kind) }))) });
	if (picked) await sorted[Number(picked.id)]!.run();
}

/** Group headers only on the first item of each group (the list shows them above that item). */
function firstOfGroup<T extends { group?: string }>(items: T[]): T[] {
	return items.map((item, i) => (i > 0 && items[i - 1]!.group === item.group ? { ...item, group: undefined } : item));
}

const SYMBOL_KIND_NAMES = ['file', 'module', 'namespace', 'package', 'class', 'method', 'property', 'field', 'constructor', 'enum', 'interface', 'function', 'variable', 'constant', 'string', 'number', 'boolean', 'array', 'object', 'key', 'null', 'enum member', 'struct', 'event', 'operator', 'type parameter'];
const symbolIcon = (kind: number): Component => ([4, 22].includes(kind) ? Box : [5, 8, 11].includes(kind) ? Braces : [10, 25].includes(kind) ? Type : [6, 7, 19, 21].includes(kind) ? Diamond : [1, 2, 3].includes(kind) ? Package : Variable);

/** Commands for the code editor: go to line, go to symbol, go to definition, word wrap. */
export function registerEditorCommands(ctx: ModuleContext, typeIds: string[]): Disposable {
	const { app } = ctx;
	const store = new DisposableStore();
	quickFix.run = (position) => void app.run('editor.quickFix', undefined, position);
	store.add({ dispose: () => (quickFix.run = undefined) });
	const when = `(${typeIds.map((id) => `activeEditorType == '${id}'`).join(' || ')})`;
	store.add(app.settings.register(editorSettings));

	const commands = [
		{
			id: 'editor.goToLine',
			title: 'Go to Line…',
			keybinding: 'Mod+G',
			when,
			handler: async () => {
				const view = activeCodeView(app);
				if (!view) return;
				const total = view.state.doc.lines;
				const current = view.state.doc.lineAt(view.state.selection.main.head).number;
				const picked = await app.quickInput.show({
					placeholder: `Line number (1 to ${total}), optionally ":column". Current line: ${current}`,
					items: (value) => {
						const m = /^\s*:?\s*(\d+)(?:\s*[:,]\s*(\d+))?\s*$/.exec(value);
						const line = m ? Number(m[1]) : NaN;
						const items = m && line >= 1 ? [{ id: `${line}:${m[2] ?? 1}`, label: `Go to line ${Math.min(line, total)}${m[2] ? `, column ${m[2]}` : ''}` }] : [];
						return { items, query: '', emptyMessage: `Type a line number between 1 and ${total}` };
					}
				});
				if (!picked) return;
				const [line, column] = picked.id.split(':').map(Number);
				const { revealLine } = await navigation();
				revealLine(view, line!, column);
			}
		},
		{
			id: 'editor.goToSymbol',
			title: 'Go to Symbol in Editor…',
			keybinding: 'Mod+Shift+O',
			when,
			handler: async () => {
				const view = activeCodeView(app);
				if (!view) return;
				const { documentSymbols, reveal } = await navigation();
				const path = app.editorArea.activeDocument?.resource;
				const provided = path ? (await askAll(path, (p) => p.symbols?.(path))).find((list) => list.length) : undefined;
				if (provided) {
					const original = view.state.selection;
					const picked = await app.quickInput.show({
						placeholder: 'Go to a symbol…',
						keepOrder: true,
						matchOnDescription: true,
						items: provided.map((s, i) => ({ id: String(i), label: `${'  '.repeat(s.depth)}${s.name}`, description: [SYMBOL_KIND_NAMES[s.kind], s.detail].filter(Boolean).join('  '), hint: String(s.selectionRange[0] + 1), icon: symbolIcon(s.kind) }))
					});
					if (picked) {
						const { from, to } = rangeOffsets(view.state.doc, provided[Number(picked.id)]!.selectionRange);
						reveal(view, from, to);
					} else {
						view.dispatch({ selection: original });
						view.focus();
					}
					return;
				}
				const symbols = documentSymbols(view.state, 1000);
				if (!symbols.length) {
					app.notifications.info('No symbols found in this file');
					return;
				}
				const original = view.state.selection;
				const picked = await app.quickInput.show({
					placeholder: 'Go to a function, class, heading…',
					items: symbols.map((s, i) => ({
						id: String(i),
						label: `${'  '.repeat(s.depth)}${s.name}`,
						description: s.kind,
						hint: `${s.line}`,
						icon: KIND_ICONS[s.kind]
					}))
				});
				if (picked) {
					const s = symbols[Number(picked.id)]!;
					reveal(view, s.from, s.to);
				} else {
					view.dispatch({ selection: original });
					view.focus();
				}
			}
		},
		{
			id: 'editor.goToDefinition',
			title: 'Go to Definition',
			keybinding: 'F12',
			when,
			handler: async (viewId?: unknown, position?: unknown) => {
				const t = targetOf(app, viewId, position);
				if (!t) return;
				const { view, pos } = t;
				const { documentSymbols, importPathAt, reveal, wordAt } = await navigation();
				const document = app.editorArea.documentOfView(typeof viewId === 'string' ? viewId : (app.editorArea.activeViewId ?? ''));
				// Language extensions know best; the heuristics below are the fallback.
				if (t.path && providersFor(t.path).some((p) => p.definition)) {
					const found = (await askAll(t.path, (p) => p.definition?.(t.path!, t.position, 'definition'))).flat();
					if (found.length) {
						await showLocations(app, found, 'Definitions', '');
						return;
					}
				}
				// An import path or relative link opens that file.
				const spec = importPathAt(view.state, pos);
				if (spec && document?.resource) {
					const target = await resolveImport(app, document.resource, spec);
					if (target) {
						await app.run('file.openPath', target);
						return;
					}
					app.notifications.info(`Cannot find "${spec}"`);
					return;
				}
				const word = wordAt(view.state, pos);
				if (!word) return;
				const symbols = documentSymbols(view.state, 1000).filter((s) => s.name === word.text);
				const target = symbols.find((s) => s.from !== word.from) ?? symbols[0];
				if (target) {
					reveal(view, target.from, target.to);
					return;
				}
				// Imported from a relative path: open that file at the declaration.
				const from = importSourceOf(view.state.doc.toString(), word.text);
				const file = from && document?.resource ? await resolveImport(app, document.resource, from) : undefined;
				if (file) {
					await app.run('file.openPath', file);
					const opened = await waitForView(app, file);
					const symbol = opened && documentSymbols(opened.state, 1000).find((s) => s.name === word.text);
					if (opened && symbol) reveal(opened, symbol.from, symbol.to);
					return;
				}
				app.notifications.info(`No definition of "${word.text}" found`, 'Definitions are found in this file and in files it imports with a relative path.');
			}
		},
		...(['implementation', 'typeDefinition', 'declaration'] as const).map((kind) => ({
			id: `editor.goTo${kind.charAt(0).toUpperCase()}${kind.slice(1)}`,
			title: { implementation: 'Go to Implementations', typeDefinition: 'Go to Type Definition', declaration: 'Go to Declaration' }[kind],
			keybinding: kind === 'implementation' ? 'Mod+F12' : undefined,
			when,
			handler: async (viewId?: unknown, position?: unknown) => {
				const t = targetOf(app, viewId, position);
				if (!t?.path) return;
				const found = (await askAll(t.path, (p) => p.definition?.(t.path!, t.position, kind))).flat();
				const name = { implementation: 'implementations', typeDefinition: 'type definition', declaration: 'declaration' }[kind];
				await showLocations(app, found, name.charAt(0).toUpperCase() + name.slice(1), providersFor(t.path).length ? `No ${name} found` : `No language extension provides ${name}s for this file`);
			}
		})),
		{
			id: 'editor.findReferences',
			title: 'Find All References',
			keybinding: 'Shift+F12',
			when,
			handler: async (viewId?: unknown, position?: unknown) => {
				const t = targetOf(app, viewId, position);
				if (!t?.path) return;
				if (!providersFor(t.path).some((p) => p.references)) {
					app.notifications.info('No language extension finds references in this file', 'Install a language extension for it from the Extensions panel.');
					return;
				}
				const found = (await askAll(t.path, (p) => p.references?.(t.path!, t.position))).flat();
				await showLocations(app, found, 'References', 'No references found');
			}
		},
		{
			id: 'editor.goToWorkspaceSymbol',
			title: 'Go to Symbol in Workspace…',
			keybinding: 'Mod+T',
			handler: async () => {
				let results: CodeSymbol[] = [];
				let request = 0;
				const path = app.editorArea.activeDocument?.resource ?? app.project.root ?? '';
				const search = async (query: string) => {
					const mine = ++request;
					const found = (await askAll(path, (p) => p.workspaceSymbols?.(query))).flat();
					if (mine === request) {
						results = found;
						app.quickInput.setValue(app.quickInput.value);
					}
				};
				let last = '';
				const picked = await app.quickInput.show({
					placeholder: 'Type to find a symbol in the workspace',
					keepOrder: true,
					items: (value) => {
						if (value !== last) {
							last = value;
							if (value.trim()) void search(value.trim());
						}
						return {
							items: results.filter((s) => s.path).map((s, i) => ({ id: String(i), label: s.name, description: [s.container, relative(app, s.path!)].filter(Boolean).join('  '), icon: symbolIcon(s.kind) })),
							query: '',
							emptyMessage: value.trim() ? 'Searching…' : 'Type a symbol name'
						};
					}
				});
				const s = picked ? results[Number(picked.id)] : undefined;
				if (s?.path) await openLocation(app, { path: s.path, range: s.selectionRange });
			}
		},
		{
			id: 'editor.renameSymbol',
			title: 'Rename Symbol',
			keybinding: 'F2',
			when,
			handler: async () => {
				const t = targetOf(app);
				if (!t?.path) return;
				const providers = providersFor(t.path).filter((p) => p.rename);
				if (!providers.length) {
					app.notifications.info('No language extension can rename in this file');
					return;
				}
				const prepared = (await askAll(t.path, (p) => p.prepareRename?.(t.path!, t.position)))[0];
				if (prepared && 'error' in prepared) {
					app.notifications.info(prepared.error);
					return;
				}
				const word = (await navigation()).wordAt(t.view.state, t.pos);
				const current = prepared?.placeholder ?? (prepared?.range ? t.view.state.sliceDoc(rangeOffsets(t.view.state.doc, prepared.range).from, rangeOffsets(t.view.state.doc, prepared.range).to) : word?.text);
				const name = await app.dialogs.prompt({ title: 'Rename Symbol', message: current ? `New name for "${current}"` : undefined, value: current ?? '' });
				if (!name || name === current) return;
				for (const p of providers) {
					const result = await p.rename!(t.path, t.position, name).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
					if (!result) continue;
					if ('error' in result) {
						app.notifications.error(`Rename failed: ${result.error}`);
						return;
					}
					await applyCodeEdits(app, result.edits, t.path);
					const files = new Set(result.edits.map((e) => e.path || t.path)).size;
					if (files > 1) app.notifications.info(`Renamed in ${files} files`, 'Files that were not open were saved with the change.');
					return;
				}
				app.notifications.info('Nothing to rename here');
			}
		},
		{
			id: 'editor.formatDocument',
			title: 'Format Document',
			keybinding: 'Shift+Alt+F',
			when,
			handler: async () => {
				const t = targetOf(app);
				if (!t?.path) return;
				const options = { tabSize: app.settings.get('editor.tabSize'), insertSpaces: app.settings.get('editor.insertSpaces') };
				const edits = (await askAll(t.path, (p) => p.format?.(t.path!, options)))[0];
				if (!edits) {
					app.notifications.info('No formatter for this file', 'Install a formatter extension from the Extensions panel.');
					return;
				}
				await applyCodeEdits(app, edits, t.path);
			}
		},
		{
			id: 'editor.quickFix',
			title: 'Quick Fix…',
			keybinding: 'Mod+.',
			when,
			handler: (viewId?: unknown, position?: unknown) => codeActions(app, viewId, position)
		},
		{ id: 'editor.refactor', title: 'Refactor…', keybinding: 'Mod+Shift+R', when, handler: () => codeActions(app, undefined, undefined, 'refactor') },
		{ id: 'editor.organizeImports', title: 'Organize Imports', keybinding: 'Shift+Alt+O', when, handler: () => codeActions(app, undefined, undefined, 'source.organizeImports') },
		{ id: 'editor.expandSelection', title: 'Expand Selection', keybinding: 'Shift+Alt+ArrowRight', when, handler: () => expandSelection(app) },
		{ id: 'editor.shrinkSelection', title: 'Shrink Selection', keybinding: 'Shift+Alt+ArrowLeft', when, handler: () => shrinkSelection(app) },
		{ id: 'editor.cut', title: 'Cut', when, hideFromPalette: true, handler: () => clip(app, true) },
		{ id: 'editor.copy', title: 'Copy', when, hideFromPalette: true, handler: () => clip(app, false) },
		{
			id: 'editor.paste',
			title: 'Paste',
			when,
			hideFromPalette: true,
			handler: async () => {
				const view = activeCodeView(app);
				const text = await navigator.clipboard.readText().catch(() => '');
				if (!view || !text || view.state.readOnly) return;
				view.dispatch(view.state.replaceSelection(text.replace(/\r\n?/g, '\n')), { userEvent: 'input.paste', scrollIntoView: true });
				view.focus();
			}
		},
		{
			id: 'editor.showProblems',
			title: 'Show Problems',
			keybinding: 'Mod+Shift+M',
			handler: async () => {
				const all = diagnostics
					.all()
					.flatMap(({ path, items }) => items.map((d) => ({ path, d })))
					.sort((a, b) => a.path.localeCompare(b.path) || a.d.severity - b.d.severity || a.d.range[0] - b.d.range[0]);
				if (!all.length) {
					app.notifications.info('No problems found');
					return;
				}
				const SEVERITY = ['Error', 'Warning', 'Info', 'Hint'];
				const picked = await app.quickInput.show({
					placeholder: `Problems (${all.length})`,
					keepOrder: true,
					matchOnDescription: true,
					items: firstOfGroup(all.slice(0, 2000).map(({ path, d }, i) => ({
						id: String(i),
						label: d.message.split('\n')[0]!,
						description: `${SEVERITY[d.severity] ?? ''}  ${relative(app, path)}:${d.range[0] + 1}${d.source ? `  ${d.source}` : ''}`,
						group: relative(app, path)
					})))
				});
				if (picked) {
					const { path, d } = all[Number(picked.id)]!;
					await openLocation(app, { path, range: d.range });
				}
			}
		},
		{
			id: 'editor.toggleWordWrap',
			title: 'Toggle Word Wrap',
			keybinding: 'Alt+Z',
			handler: () => app.settings.set('editor.wordWrap', !app.settings.get('editor.wordWrap'))
		}
	];
	for (const c of commands) store.add(app.commands.register({ ...c, category: 'Editor', owner: ctx.id }));
	// Problems that language extensions report; hidden while there are none.
	store.add(
		app.statusBar.register({
			id: 'editor.problems',
			name: 'Problems',
			alignment: 'left',
			priority: 40,
			text: () => {
				void diagnostics.version;
				const { errors, warnings } = diagnostics.counts();
				if (!errors && !warnings) return '';
				return [errors && t(`${errors} error${errors === 1 ? '' : 's'}`), warnings && t(`${warnings} warning${warnings === 1 ? '' : 's'}`)].filter(Boolean).join(', ');
			},
			tooltip: () => 'Show Problems',
			command: 'editor.showProblems'
		})
	);
	store.add(
		app.menus.registerItems([
			{ menu: 'editor/tab/context', command: 'editor.goToSymbol', group: '6_code', order: 1, when },
			{ menu: 'editor/tab/context', command: 'editor.goToLine', group: '6_code', order: 2, when },
			{ menu: 'editor/context', command: 'editor.cut', group: '0_clip', order: 1, when },
			{ menu: 'editor/context', command: 'editor.copy', group: '0_clip', order: 2, when },
			{ menu: 'editor/context', command: 'editor.paste', group: '0_clip', order: 3, when },
			{ menu: 'editor/context', command: 'editor.quickFix', group: '2_change', order: 0, when },
			{ menu: 'editor/context', command: 'editor.refactor', group: '2_change', order: 3, when },
			{ menu: 'editor/context', command: 'editor.goToDefinition', group: '1_navigation', order: 1, when },
			{ menu: 'editor/context', command: 'editor.findReferences', group: '1_navigation', order: 2, when },
			{ menu: 'editor/context', command: 'editor.goToImplementation', group: '1_navigation', order: 3, when },
			{ menu: 'editor/context', command: 'editor.renameSymbol', group: '2_change', order: 1, when },
			{ menu: 'editor/context', command: 'editor.formatDocument', group: '2_change', order: 2, when }
		])
	);
	return store;
}

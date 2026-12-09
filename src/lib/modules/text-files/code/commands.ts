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
import { statPath } from '#lib/app/native-project.ts';
import type { ModuleContext } from '#lib/app/module.ts';
import type { AnySettingDefinition } from '#lib/core/settings/settings-service.ts';
import { dirname, join, samePath } from '#lib/core/paths/paths.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { DisposableStore } from '#lib/core/lifecycle/disposable.ts';
import { documentSymbols, importPathAt, revealLine, reveal, wordAt, type SymbolKind } from './navigation';
import { activeCodeView, codeView } from './views';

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
	}
}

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
	{ key: 'editor.highlightSelectionMatches', title: 'Highlight Matches of the Selection', category: C, type: 'boolean', default: true }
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
	const escaped = name.replace(/[$]/g, '\\$');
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

/** Commands for the code editor: go to line, go to symbol, go to definition, word wrap. */
export function registerEditorCommands(ctx: ModuleContext, typeIds: string[]): Disposable {
	const { app } = ctx;
	const store = new DisposableStore();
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
				const view = typeof viewId === 'string' ? codeView(viewId) : activeCodeView(app);
				if (!view) return;
				const pos = typeof position === 'number' ? position : view.state.selection.main.head;
				const document = app.editorArea.documentOfView(typeof viewId === 'string' ? viewId : (app.editorArea.activeViewId ?? ''));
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
		{
			id: 'editor.toggleWordWrap',
			title: 'Toggle Word Wrap',
			keybinding: 'Alt+Z',
			handler: () => app.settings.set('editor.wordWrap', !app.settings.get('editor.wordWrap'))
		}
	];
	for (const c of commands) store.add(app.commands.register({ ...c, category: 'Editor', owner: ctx.id }));
	store.add(
		app.menus.registerItems([
			{ menu: 'editor/tab/context', command: 'editor.goToSymbol', group: '6_code', order: 1, when },
			{ menu: 'editor/tab/context', command: 'editor.goToLine', group: '6_code', order: 2, when }
		])
	);
	return store;
}

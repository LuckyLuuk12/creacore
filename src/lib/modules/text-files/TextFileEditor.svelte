<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { Annotation, Compartment, EditorState, Transaction, type Extension } from '@codemirror/state';
	import {
		EditorView,
		crosshairCursor,
		drawSelection,
		dropCursor,
		highlightActiveLine,
		highlightActiveLineGutter,
		highlightSpecialChars,
		keymap,
		lineNumbers,
		rectangularSelection
	} from '@codemirror/view';
	import { defaultKeymap, history, historyField, historyKeymap, indentWithTab, isolateHistory, redoDepth, undoDepth } from '@codemirror/commands';
	import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
	import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from '@codemirror/language';
	import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
	import { getApp } from '#lib/app/app-context.ts';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { foldingChanged } from './code/annotations';
	import { languageOf } from './code/languages';
	import { codeTheme } from './code/theme';
	import { registerCodeView } from './code/views';
	import { languageFeatures } from './code/intelligence.svelte';
	import type { LiveView, TextFileModel } from './model.svelte';
	import { textFileBars, type TextFileBar } from './bars.svelte';
	import { extname } from '#lib/core/paths/paths.ts';
	import X from '@lucide/svelte/icons/x';
	import { ContextMenu } from 'bits-ui';
	import ContextMenuEntries from '#lib/shell/ContextMenuEntries.svelte';
	import EditorActions from './EditorActions.svelte';
	import TouchBar from './TouchBar.svelte';

	/** Code and text editor (CodeMirror 6): highlighting, folding, search, multiple cursors. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const language = $derived(languageOf(editor.document.resource ?? editor.document.title));

	const touch = $derived(!!app.context.get('isMobile'));

	let host = $state<HTMLDivElement>();
	let view: EditorView | undefined;
	let cursor = $state({ line: 1, column: 1, selected: 0 });
	let lines = $state(1);

	const setting = <K extends Parameters<typeof app.settings.get>[0]>(key: K) => app.settings.get(key);
	const config = $derived({
		fontSize: setting('editor.fontSize'),
		tabSize: setting('editor.tabSize'),
		insertSpaces: setting('editor.insertSpaces'),
		detectIndentation: setting('editor.detectIndentation'),
		wordWrap: setting('editor.wordWrap'),
		lineNumbers: setting('editor.lineNumbers'),
		activeLine: setting('editor.highlightActiveLine'),
		brackets: setting('editor.bracketMatching'),
		autoClose: setting('editor.autoClosingBrackets'),
		folding: setting('editor.folding'),
		completion: setting('editor.autocomplete'),
		matches: setting('editor.highlightSelectionMatches')
	});

	// Settings live in compartments so they change without rebuilding the editor.
	const compartments = {
		language: new Compartment(),
		indent: new Compartment(),
		wrap: new Compartment(),
		gutter: new Compartment(),
		features: new Compartment(),
		readOnly: new Compartment(),
		live: new Compartment()
	};

	/** Tabs when the file mostly indents with tabs, else spaces (with detection on). */
	function indentation(text: string): { spaces: boolean; size: number } {
		const fallback = { spaces: config.insertSpaces, size: config.tabSize };
		if (!config.detectIndentation) return fallback;
		let tabs = 0;
		let spaces = 0;
		const widths = new Map<number, number>();
		for (const line of text.split('\n', 2000)) {
			if (line.startsWith('\t')) tabs++;
			else {
				const m = /^( +)\S/.exec(line);
				if (m) {
					spaces++;
					const w = m[1]!.length;
					if (w === 2 || w === 4 || w === 8) widths.set(w, (widths.get(w) ?? 0) + 1);
				}
			}
		}
		if (!tabs && !spaces) return fallback;
		if (tabs >= spaces) return { spaces: false, size: config.tabSize };
		const size = [...widths.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? config.tabSize;
		return { spaces: true, size: Math.min(size, 4) === 2 ? 2 : size };
	}

	function indentExtension(text: string): Extension {
		const { spaces, size } = indentation(text);
		return [EditorState.tabSize.of(size), indentUnit.of(spaces ? ' '.repeat(size) : '\t')];
	}

	function gutterExtension(): Extension {
		return [config.lineNumbers ? [lineNumbers(), config.activeLine ? highlightActiveLineGutter() : []] : [], config.folding ? foldGutter({ foldingChanged }) : []];
	}

	function featureExtension(): Extension {
		return [
			config.activeLine ? highlightActiveLine() : [],
			config.brackets ? bracketMatching() : [],
			config.autoClose ? closeBrackets() : [],
			config.completion ? autocompletion() : [],
			config.matches ? highlightSelectionMatches() : []
		];
	}

	// Ctrl+G is Go to Line in the app, so CodeMirror's "find next" keeps only F3.
	const search_keys = searchKeymap.filter((b) => b.key !== 'Mod-g' && b.key !== 'Shift-Mod-g');

	function updateCursor(state: EditorState) {
		const main = state.selection.main;
		const line = state.doc.lineAt(main.head);
		cursor = { line: line.number, column: main.head - line.from + 1, selected: state.selection.ranges.reduce((n, r) => n + r.to - r.from, 0) };
		lines = state.doc.lines;
	}

	/** The loaded grammar, kept so a restored state gets it back. */
	let languageExtension: Extension = [];
	/** The latest state, so the history can be written after the view is gone. */
	let latest: EditorState | undefined;
	/** Whether the stored history was looked at (once per editor). */
	let restoreTried = false;
	/** Whether the editor has shown the loaded file (changes after that are undoable). */
	let seenLoaded = false;
	/**
	 * Line break of the file. CodeMirror holds lines with LF only, so the
	 * text goes back to the model with the file's own breaks; otherwise a
	 * Windows (CRLF) file would count as changed on opening and be saved
	 * with other line breaks.
	 */
	let eol = '\n';
	/** Marks changes that come from the model, which are not to be written back to it. */
	const fromModel = Annotation.define<boolean>();
	const lineBreakOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');
	const withEol = (state: EditorState) => state.doc.sliceString(0, state.doc.length, eol);

	const HISTORY_KIND = 'text';
	const MAX_HISTORY_BYTES = 16 * 1024 * 1024;

	function historyJson(state: EditorState): unknown {
		return state.toJSON({ history: historyField });
	}

	function encodeHistory(json: unknown): Uint8Array | undefined {
		const bytes = new TextEncoder().encode(JSON.stringify(json));
		return bytes.byteLength <= MAX_HISTORY_BYTES ? bytes : undefined;
	}

	async function serializeHistory(): Promise<Uint8Array | undefined> {
		const state = latest;
		if (!state || (!undoDepth(state) && !redoDepth(state))) return undefined;
		return encodeHistory(historyJson(state));
	}

	function extensions(text: string): Extension {
		return [
				highlightSpecialChars(),
				history(),
				drawSelection(),
				dropCursor(),
				EditorState.allowMultipleSelections.of(true),
				indentOnInput(),
				rectangularSelection(),
				crosshairCursor(),
				search({ top: true }),
				keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...search_keys, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
				codeTheme,
				compartments.language.of(languageExtension),
				compartments.indent.of(indentExtension(text)),
				compartments.wrap.of(config.wordWrap ? EditorView.lineWrapping : []),
				compartments.gutter.of(gutterExtension()),
				compartments.features.of(featureExtension()),
				compartments.readOnly.of(EditorState.readOnly.of(!model.loaded || model.readOnly)),
				compartments.live.of(untrack(() => model.live)?.extension ?? []),
				EditorView.updateListener.of((update) => {
					latest = update.state;
					if (update.docChanged) {
						const text = withEol(update.state);
						if (!update.transactions.some((t) => t.annotation(fromModel))) model.live?.edit(update.changes, liveView);
						if (text !== model.text && !update.transactions.some((t) => t.annotation(fromModel))) {
							model.text = text;
							editor.document.dirty = true;
							app.documents.notifyContentChanged(editor.document);
						}
						const path = editor.document.resource;
						if (path) app.histories.changed(path, HISTORY_KIND);
					}
					if (update.docChanged || update.selectionSet) updateCursor(update.state);
				}),
				languageFeatures(() => editor.document.resource),
				EditorView.contentAttributes.of({ 'aria-label': editor.document.title })
		];
	}

	/** With Live Share: the changes of others, made one by one, so that the cursor and the undo steps here stay right. */
	const liveView: LiveView = {
		text: () => view?.state.doc.toString() ?? '',
		apply: (changes) => view?.dispatch({ changes, annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true), fromModel.of(true)] })
	};

	/** Brings back the undo history of an earlier tab or session, if the text still matches. */
	async function restoreHistory() {
		const path = editor.document.resource;
		await tick();
		if (!path || !view) return;
		let json = app.histories.take<{ doc?: string }>(path, HISTORY_KIND);
		if (!json) {
			const bytes = await app.histories.read(path, HISTORY_KIND);
			if (!bytes?.byteLength) return;
			try {
				json = JSON.parse(new TextDecoder().decode(bytes)) as { doc?: string };
			} catch {
				return;
			}
		}
		const current = view?.state;
		// Only into an untouched editor whose text is what the history ends with.
		if (!view || !current || undoDepth(current) || redoDepth(current) || json.doc !== current.doc.toString()) return;
		try {
			const state = EditorState.fromJSON(json, { extensions: extensions(current.doc.toString()) }, { history: historyField });
			view.setState(state);
			latest = state;
			updateCursor(state);
		} catch (error) {
			app.log.warn(`Restoring the undo history of ${path} failed: ${String(error)}`);
		}
	}

	onMount(() => {
		eol = lineBreakOf(model.text);
		const state = EditorState.create({ doc: model.text, extensions: extensions(model.text) });
		latest = state;
		view = new EditorView({ state, parent: host! });
		updateCursor(state);
		const unregister = registerCodeView(editor.viewId, view);
		const path = editor.document.resource;
		const tracked = path ? app.histories.track(path, HISTORY_KIND, serializeHistory) : undefined;
		return () => {
			unregister();
			if (path && latest && (undoDepth(latest) || redoDepth(latest))) app.histories.keep(path, HISTORY_KIND, historyJson(latest), serializeHistory);
			tracked?.dispose();
			view?.destroy();
			view = undefined;
		};
	});

	// Once the file has loaded, bring back its undo history.
	$effect(() => {
		if (!model.loaded || restoreTried || !view) return;
		restoreTried = true;
		void restoreHistory();
	});

	$effect(() => {
		const live = model.live;
		if (!view) return;
		// First the same text as the others have (the effect below may not have run yet).
		untrack(() => syncText());
		view.dispatch({ effects: compartments.live.reconfigure(live?.extension ?? []) });
		return live?.show(liveView);
	});

	// Load the grammar for the file type.
	$effect(() => {
		const lang = language;
		let cancelled = false;
		if (!lang) {
			languageExtension = [];
			view?.dispatch({ effects: compartments.language.reconfigure([]) });
			return;
		}
		void lang.load().then((extension) => {
			if (cancelled) return;
			languageExtension = extension;
			view?.dispatch({ effects: compartments.language.reconfigure(extension) });
		}).catch((error: unknown) => app.log.warn(`The colors for ${lang.label} could not be loaded: ${String(error)}`));
		return () => (cancelled = true);
	});

	// Apply setting changes.
	$effect(() => {
		void config;
		if (!view) return;
		view.dispatch({
			effects: [
				compartments.indent.reconfigure(indentExtension(view.state.doc.toString())),
				compartments.wrap.reconfigure(config.wordWrap ? EditorView.lineWrapping : []),
				compartments.gutter.reconfigure(gutterExtension()),
				compartments.features.reconfigure(featureExtension())
			]
		});
	});

	// Text changed elsewhere (another view of the document, a reload): replace only what differs.
	$effect(syncText);
	function syncText() {
		let text = model.text;
		const loaded = model.loaded;
		const locked = !loaded || model.readOnly;
		if (!view) return;
		const loadedText = seenLoaded;
		if (loaded) seenLoaded = true;
		view.dispatch({ effects: compartments.readOnly.reconfigure(EditorState.readOnly.of(locked)) });
		if (!loadedText || text.includes('\n')) eol = lineBreakOf(text);
		const current = view.state.doc.toString();
		// Compared as CodeMirror holds it: only real changes are applied.
		text = text.replace(/\r\n?/g, '\n');
		if (current === text) return;
		let start = 0;
		while (start < current.length && start < text.length && current[start] === text[start]) start++;
		let endA = current.length;
		let endB = text.length;
		while (endA > start && endB > start && current[endA - 1] === text[endB - 1]) {
			endA--;
			endB--;
		}
		// The file arriving after the editor opened is not an edit to undo.
		const initial = !loadedText;
		view.dispatch({ changes: { from: start, to: endA, insert: text.slice(start, endB) }, annotations: [Transaction.addToHistory.of(!initial && !model.live), isolateHistory.of('full'), fromModel.of(true)] });
		if (!loaded || view.state.doc.length === text.length) view.dispatch({ effects: compartments.indent.reconfigure(indentExtension(text)) });
	}

	// Focus the text when the tab is shown.
	$effect(() => {
		if (editor.visible) queueMicrotask(() => view?.focus());
	});

	// A bar offering another editor for this file (other modules add them).
	let bar = $state<TextFileBar | undefined>(undefined);
	let dismissed = $state(new Set<string>());
	$effect(() => {
		const path = editor.document.resource;
		const text = model.text;
		const candidates = path ? textFileBars.filter((b) => b.extensions.includes(extname(path)) && !dismissed.has(b.id)) : [];
		if (!path || !candidates.length) {
			bar = undefined;
			return;
		}
		// Typing should not test the file on every key.
		const timer = setTimeout(() => (bar = candidates.find((b) => b.matches(path, text))), bar ? 400 : 0);
		return () => clearTimeout(timer);
	});

	function onClick(event: MouseEvent) {
		if (!(event.ctrlKey || event.metaKey) || !view) return;
		const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
		if (pos === null) return;
		event.preventDefault();
		void app.run('editor.goToDefinition', editor.viewId, pos);
	}

	/** Commands of the right-click menu act on the cursor: it goes where was clicked, unless that is selected text. */
	function onContextMenu(event: MouseEvent) {
		// A long press has just selected the word under the finger.
		if (!view || touch || (event as PointerEvent).pointerType === 'touch') return;
		const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
		if (pos === null || view.state.selection.ranges.some((r) => r.from <= pos && pos <= r.to)) return;
		view.dispatch({ selection: { anchor: pos } });
	}
</script>

<div class="text-file" style:--cc-code-font-size="{config.fontSize}px">
	{#if bar}
		{@const Icon = bar.icon}
		<div class="file-bar" role="status">
			{#if Icon}<Icon size={14} aria-hidden="true" />{/if}
			<span class="file-bar-message">{bar.message}</span>
			<button type="button" class="file-bar-action" onclick={() => bar && editor.document.resource && bar.run(editor.document.resource)}>{bar.action}</button>
			<button type="button" class="file-bar-close" aria-label="Hide this bar" title="Hide this bar" onclick={() => bar && (dismissed = new Set([...dismissed, bar.id]))}><X size={13} /></button>
		</div>
	{/if}
	<ContextMenu.Root>
		<!-- On phones a long press selects text. -->
		<ContextMenu.Trigger class="cc-code-trigger" disabled={touch}>
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div class="code" bind:this={host} onmousedown={onClick} oncontextmenu={onContextMenu}></div>
		</ContextMenu.Trigger>
		<ContextMenu.Portal>
			<ContextMenu.Content
				class="cc-menu-content"
				onCloseAutoFocus={(e) => {
					e.preventDefault();
					// Not when the command opened something that has the focus now.
					if (!document.activeElement || document.activeElement === document.body) view?.focus();
				}}
			>
				<ContextMenuEntries menu="editor/context" />
			</ContextMenu.Content>
		</ContextMenu.Portal>
	</ContextMenu.Root>
	{#if touch && app.settings.get('editor.touchBar')}<TouchBar view={() => view} />{/if}
	<div class="footer">
		<span class="path" title={editor.document.resource}>{editor.document.resource ?? 'Not saved to a file yet'}</span>
		<span class="info">
			<EditorActions viewId={editor.viewId} />
			<button type="button" title="Go to Line (Ctrl+G)" onclick={() => app.run('editor.goToLine')}>
				Ln {cursor.line}, Col {cursor.column}{cursor.selected ? ` (${cursor.selected} selected)` : ''}
			</button>
			<span>{lines} lines</span>
			<span>{language?.label ?? 'Plain Text'}</span>
		</span>
	</div>
</div>

<style>
	.text-file {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--cc-bg-editor);
	}
	.file-bar {
		display: flex;
		align-items: center;
		gap: var(--cc-space-3, 8px);
		padding: 4px var(--cc-space-5, 12px);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-accent-muted);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-sm);
	}
	.file-bar-message {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.file-bar-action {
		height: 22px;
		padding: 0 10px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-accent);
		color: var(--cc-accent-fg, #fff);
		font: inherit;
		cursor: pointer;
	}
	.file-bar-close {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg-muted);
		cursor: pointer;
	}
	.file-bar-close:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	:global(.cc-code-trigger) {
		display: contents;
	}
	.code {
		flex: 1;
		min-height: 0;
		overflow: hidden;
	}
	.code :global(.cm-editor) {
		height: 100%;
	}
	.footer {
		display: flex;
		justify-content: space-between;
		gap: var(--cc-space-4);
		padding: var(--cc-space-1) var(--cc-space-5);
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	.path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.info {
		display: flex;
		flex: none;
		gap: var(--cc-space-4);
	}
	.info button {
		padding: 0;
		border: none;
		background: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.info button:hover {
		color: var(--cc-fg);
	}
</style>

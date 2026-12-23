<script lang="ts">
	import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionSource } from '@codemirror/autocomplete';
	import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
	import { bracketMatching, indentOnInput, indentUnit } from '@codemirror/language';
	import { Annotation, Compartment, EditorState, Prec, Transaction } from '@codemirror/state';
	import { drawSelection, EditorView, keymap, lineNumbers } from '@codemirror/view';
	import { onMount } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import { languageOf } from '#lib/modules/text-files/code/languages.ts';
	import { codeTheme } from '#lib/modules/text-files/code/theme.ts';

	/** The code of one cell. Grows with its text; the notebook scrolls. */
	interface Props {
		text: string;
		/** E.g. `py`, for the colours. */
		extension: string;
		readOnly: boolean;
		focused: boolean;
		label: string;
		/** Suggestions in place of those of the language. */
		suggest?: CompletionSource;
		onchange: (text: string) => void;
		onfocus: () => void;
		/** Keys for the notebook. Returns whether it took the key. */
		onkey: (event: KeyboardEvent, edge: { top: boolean; bottom: boolean }) => boolean;
	}
	let { text, extension, readOnly, focused, label, suggest, onchange, onfocus, onkey }: Props = $props();
	const app = getApp();
	let host = $state<HTMLDivElement>();
	let view: EditorView | undefined;
	const [language, locked, options] = [new Compartment(), new Compartment(), new Compartment()];
	const outside = Annotation.define<boolean>();
	const own = $derived([app.settings.get('editor.wordWrap') ? EditorView.lineWrapping : [], app.settings.get('notebooks.lineNumbers') ? lineNumbers() : [], app.settings.get('editor.autocomplete') ? autocompletion(suggest ? { override: [suggest] } : {}) : [], app.settings.get('editor.autoClosingBrackets') ? closeBrackets() : []]);

	onMount(() => {
		view = new EditorView({
			parent: host!,
			state: EditorState.create({
				doc: text,
				extensions: [
					Prec.highest(
						EditorView.domEventHandlers({
							keydown(event, v) {
								const { head, empty } = v.state.selection.main;
								const line = v.state.doc.lineAt(head).number;
								if (!onkey(event, { top: empty && line === 1, bottom: empty && line === v.state.doc.lines })) return false;
								event.preventDefault();
								event.stopPropagation();
								return true;
							},
							focus: () => onfocus()
						})
					),
					history(),
					drawSelection(),
					indentOnInput(),
					bracketMatching(),
					indentUnit.of('    '),
					keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
					codeTheme,
					language.of([]),
					locked.of(EditorState.readOnly.of(readOnly)),
					options.of(own),
					EditorView.theme({ '&': { height: 'auto', background: 'transparent' }, '.cm-scroller': { overflowX: 'auto', overflowY: 'visible' }, '.cm-gutters': { background: 'transparent', border: 'none' } }),
					EditorView.contentAttributes.of({ 'aria-label': label }),
					EditorView.updateListener.of((u) => {
						if (u.docChanged && !u.transactions.some((t) => t.annotation(outside))) onchange(u.state.doc.toString());
					})
				]
			})
		});
		if (focused) view.focus();
		return () => view?.destroy();
	});

	$effect(() => {
		const next = text.replace(/\r\n?/g, '\n');
		if (!view || view.state.doc.toString() === next) return;
		view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next }, annotations: [outside.of(true), Transaction.addToHistory.of(false)] });
	});
	$effect(() => view?.dispatch({ effects: locked.reconfigure(EditorState.readOnly.of(readOnly)) }));
	$effect(() => view?.dispatch({ effects: options.reconfigure(own) }));
	$effect(() => {
		let gone = false;
		void languageOf(`cell.${extension}`)
			?.load()
			.then((l) => gone || view?.dispatch({ effects: language.reconfigure(l) }));
		return () => (gone = true);
	});
	$effect(() => {
		if (focused && view && !view.hasFocus) view.focus();
	});
</script>

<div class="code" bind:this={host} style:font-size="{app.settings.get('editor.fontSize')}px"></div>

<style>
	.code {
		min-width: 0;
	}
	.code :global(.cm-editor.cm-focused) {
		outline: none;
	}
	.code :global(.cc-notebook-help) {
		max-width: 420px;
		max-height: 260px;
		overflow: auto;
		font-family: var(--cc-font-mono);
		font-size: var(--cc-font-size-xs);
		white-space: pre-wrap;
	}
</style>

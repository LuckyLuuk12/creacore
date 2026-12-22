<script lang="ts">
	import { autocompletion, closeBrackets, completionKeymap } from '@codemirror/autocomplete';
	import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
	import { sql, SQLite } from '@codemirror/lang-sql';
	import { bracketMatching } from '@codemirror/language';
	import { Compartment, EditorState, Prec } from '@codemirror/state';
	import { EditorView, keymap, placeholder } from '@codemirror/view';
	import { onMount, untrack } from 'svelte';
	import { codeTheme } from '#lib/modules/text-files/code/theme.ts';
	import type { TableInfo } from './engine';

	/** A small code editor for SQL that knows the tables. */
	interface Props {
		value: string;
		tables: readonly TableInfo[];
		/** Gets the selection, or everything. */
		onrun: (sql: string) => void;
	}
	let { value = $bindable(), tables, onrun }: Props = $props();
	let host = $state<HTMLDivElement>();
	let view: EditorView | undefined;
	const language = new Compartment();
	const known = () => sql({ dialect: SQLite, schema: Object.fromEntries(tables.map((t) => [t.name.replace(/\./g, '\\.'), t.columns.map((c) => c.name)])) });

	onMount(() => {
		const run = () => {
			const { from, to, empty } = view!.state.selection.main;
			onrun(empty ? view!.state.doc.toString() : view!.state.sliceDoc(from, to));
			return true;
		};
		view = new EditorView({
			parent: host!,
			state: EditorState.create({
				doc: value,
				extensions: [
					Prec.highest(keymap.of([{ key: 'Mod-Enter', run }])),
					history(),
					closeBrackets(),
					bracketMatching(),
					autocompletion(),
					keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
					language.of(known()),
					placeholder('SELECT * FROM …'),
					EditorView.lineWrapping,
					EditorView.contentAttributes.of({ 'aria-label': 'SQL' }),
					codeTheme,
					EditorView.updateListener.of((u) => {
						if (u.docChanged) value = u.state.doc.toString();
					})
				]
			})
		});
		view.focus();
		return () => view?.destroy();
	});
	$effect(() => {
		void tables;
		untrack(() => view?.dispatch({ effects: language.reconfigure(known()) }));
	});
	$effect(() => {
		const text = value;
		if (view && text !== view.state.doc.toString()) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
	});
</script>

<div class="box" bind:this={host}></div>

<style>
	.box {
		height: 130px;
		min-height: 60px;
		max-height: 60vh;
		overflow: hidden;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		resize: vertical;
	}
	.box :global(.cm-editor) {
		height: 100%;
	}
</style>

<script lang="ts">
	import ListTree from '@lucide/svelte/icons/list-tree';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import SearchInput from '#lib/components/ui/SearchInput.svelte';
	import { extname } from '#lib/core/paths/paths.ts';
	import { editText, undoKey } from '#lib/modules/text-files/edits.ts';
	import { codeView } from '#lib/modules/text-files/code/views.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import DataTree from './DataTree.svelte';
	import { formatOf } from './formats';
	import { Problem, type Action, type DataNode } from './node';

	/** JSON, YAML and TOML as a tree whose values can be changed, next to the source. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const ext = $derived(extname(editor.document.resource ?? editor.document.title));
	const format = $derived(formatOf(ext));
	let query = $state('');
	let root = $state.raw<DataNode>();
	let error = $state<string>();

	function read(text: string) {
		try {
			root = format.parse(text);
			error = undefined;
		} catch (e) {
			const line = e instanceof Problem ? `Line ${text.slice(0, e.at).split('\n').length}: ` : '';
			error = line + (e instanceof Error ? e.message : String(e));
		}
	}
	let parsed: string | undefined;
	$effect(() => {
		const { text, loaded } = model;
		if (!loaded || text === parsed) return;
		// Typing in the source of a large file should not wait for the tree.
		const timer = setTimeout(() => ((parsed = text), read(text)), parsed === undefined || text.length < 50_000 ? 0 : 300);
		return () => clearTimeout(timer);
	});

	function act(action: Action): boolean {
		try {
			const text = format.apply(model.text, action);
			format.parse(text);
			editText(app, editor, text);
			parsed = model.text;
			read(model.text);
			return true;
		} catch (e) {
			app.notifications.warn('This change could not be made', e instanceof Error ? e.message : String(e));
			return false;
		}
	}
	/** Shows the place in the source beside it. */
	function follow(node: DataNode) {
		const view = codeView(editor.viewId);
		if (!view || !view.dom.offsetParent) return;
		const at = Math.min(view.state.doc.length, model.text.slice(0, node.keyFrom ?? node.from).replace(/\r\n/g, '\n').length);
		view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
	}
</script>

<SplitEditor {editor} id="data" label="Data Toolbar" viewIcon={ListTree} viewLabel="Tree" edits>
	{#snippet tools()}
		<div class="search"><SearchInput bind:value={query} placeholder="Find name or value" label="Find name or value" /></div>
	{/snippet}
	{#snippet view()}
		<div class="data">
			{#if error}<div class="error">{error}{root ? ' The tree shows the last version without mistakes.' : ''}</div>{/if}
			{#if root}<div class="tree"><DataTree {root} {query} locked={model.readOnly || !model.loaded || !!error} {act} onkey={(e) => undoKey(editor, e)} onselect={follow} /></div>
			{:else if error}<EmptyState title="The tree cannot be shown">Correct the mistake in the source.</EmptyState>{/if}
		</div>
	{/snippet}
</SplitEditor>

<style>
	.search {
		width: 220px;
	}
	.data {
		display: flex;
		flex-direction: column;
		height: 100%;
	}
	.tree {
		flex: 1;
		min-height: 0;
	}
	.error {
		flex: none;
		padding: 6px 10px;
		background: color-mix(in srgb, var(--cc-danger) 14%, transparent);
		font-size: var(--cc-font-size-xs);
	}
</style>

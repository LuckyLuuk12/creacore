<script lang="ts">
	import Trash from '@lucide/svelte/icons/trash-2';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { parseSnippets, toStored, withOwnNames, type Snippet } from './snippets';
	import { projectSnippets } from './state.svelte';

	/** The user's snippets as a list with a form. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as { selected?: string });
	const snippets = $derived(withOwnNames(parseSnippets(app.settings.get('snippets.user'))));
	let filter = $state('');
	const shown = $derived(snippets.filter((s) => `${s.name} ${s.prefix} ${s.description ?? ''}`.toLowerCase().includes(filter.trim().toLowerCase())));
	let selected = $state<string>();
	$effect(() => {
		if (model.selected) selected = model.selected;
	});
	const current = $derived(snippets.find((s) => s.name === selected) ?? snippets[0]);

	const store = (list: Snippet[]) => app.settings.set('snippets.user', toStored(list));
	function change(part: Partial<Snippet>) {
		if (!current) return;
		const { name } = current;
		if (part.name !== undefined && (!part.name.trim() || snippets.some((s) => s.name === part.name && s.name !== name))) return void app.notifications.warn('Every snippet needs its own name');
		store(snippets.map((s) => (s.name === name ? { ...s, ...part } : s)));
		if (part.name) selected = part.name;
	}
	function add() {
		let name = 'New snippet';
		for (let i = 2; snippets.some((s) => s.name === name); i++) name = `New snippet ${i}`;
		store([...snippets, { name, prefix: 'new', body: '$0' }]);
		selected = name;
	}
	function remove() {
		if (!current) return;
		const gone = current;
		store(snippets.filter((s) => s.name !== gone.name));
		app.notifications.notify({ severity: 'info', title: `Removed "${gone.name}"`, actions: [{ label: 'Undo', run: () => store([...parseSnippets(app.settings.get('snippets.user')), gone]) }] });
	}
</script>

<div class="snippets">
	<aside>
		<div class="top"><input type="search" placeholder="Find" aria-label="Find a snippet" bind:value={filter} /><Button size="sm" onclick={add}>New</Button></div>
		<ul>
			{#each shown as s (s.name)}<li><button type="button" aria-pressed={current?.name === s.name} onclick={() => (selected = s.name)}>{s.name}<small>{s.prefix}{s.scope ? `, ${s.scope}` : ''}</small></button></li>{/each}
		</ul>
		{#if projectSnippets.list.length}<p>And {projectSnippets.list.length} from the .vscode folder of this project.</p>{/if}
	</aside>
	{#if current}
		<form onsubmit={(e) => e.preventDefault()}>
			<div class="row"><label>Name <input value={current.name} onchange={(e) => change({ name: e.currentTarget.value.trim() })} /></label><IconButton icon={Trash} size={15} label="Remove Snippet" onclick={remove} /></div>
			<label>Typed text <input value={current.prefix} spellcheck="false" autocapitalize="off" onchange={(e) => change({ prefix: e.currentTarget.value.trim() || current.prefix })} /></label>
			<label>Files <input value={current.scope ?? ''} placeholder="All files. For example: ts, svelte" spellcheck="false" autocapitalize="off" onchange={(e) => change({ scope: e.currentTarget.value.trim() || undefined })} /></label>
			<label>Description <input value={current.description ?? ''} onchange={(e) => change({ description: e.currentTarget.value.trim() || undefined })} /></label>
			<label class="body">Code <textarea spellcheck="false" autocapitalize="off" value={current.body} onchange={(e) => change({ body: e.currentTarget.value })}></textarea></label>
			<p><code>$1</code> and <code>$2</code> are the places to fill in, <code>{'${1:name}'}</code> has a text to start with, <code>$0</code> is where the cursor ends. Write <code>\$</code> for a dollar sign.</p>
		</form>
	{:else}
		<EmptyState title="No snippets yet">Select code in an editor and choose New Snippet from Selection, or press New.</EmptyState>
	{/if}
</div>

<style>
	.snippets {
		display: flex;
		height: 100%;
		background: var(--cc-bg-editor);
		font-size: var(--cc-font-size-sm);
	}
	aside {
		display: flex;
		flex: 0 0 clamp(150px, 32%, 260px);
		flex-direction: column;
		border-right: var(--cc-border-width) solid var(--cc-border);
	}
	.top,
	.row {
		display: flex;
		align-items: flex-end;
		gap: var(--cc-space-2);
	}
	.top {
		padding: var(--cc-space-2);
	}
	.row label {
		flex: 1;
	}
	ul {
		flex: 1;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	li button {
		width: 100%;
		padding: var(--cc-space-2) var(--cc-space-3);
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	li button:hover,
	li button[aria-pressed='true'] {
		background: var(--cc-bg-hover);
	}
	small {
		display: block;
		color: var(--cc-fg-subtle);
	}
	form {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: var(--cc-space-3);
		min-width: 0;
		padding: var(--cc-space-4);
		overflow: auto;
	}
	label {
		display: grid;
		gap: 4px;
		color: var(--cc-fg-muted);
	}
	.body {
		flex: 1;
		grid-template-rows: auto 1fr;
	}
	input,
	textarea {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		padding: 5px var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	textarea {
		min-height: 160px;
		font-family: var(--cc-font-mono);
		font-size: 12px;
		tab-size: 4;
		resize: none;
	}
	p {
		margin: 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	aside p {
		padding: var(--cc-space-2);
	}
</style>

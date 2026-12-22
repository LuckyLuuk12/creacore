<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import PluginTree from './PluginTree.svelte';
	import type { Node } from './tree';
	import Select from '#lib/components/ui/Select.svelte';

	/** Draws what a plugin described. All of it is text and values; nothing is taken as markup. */
	let { node, use }: { node: Node; use: (call: string, value?: unknown) => void } = $props();

	const url = $derived.by(() => {
		if (node.type !== 'image') return undefined;
		const made = URL.createObjectURL(new Blob([node.bytes.slice()], { type: node.mime }));
		untrack(() => old && URL.revokeObjectURL(old));
		old = made;
		return made;
	});
	let old: string | undefined;
	onDestroy(() => old && URL.revokeObjectURL(old));
</script>

{#if node.type === 'column' || node.type === 'row'}
	<div class={node.type}>{#each node.children as child, i (i)}<PluginTree node={child} {use} />{/each}</div>
{:else if node.type === 'heading'}
	<h3>{node.text}</h3>
{:else if node.type === 'text'}
	<p class:subtle={node.subtle}>{node.text}</p>
{:else if node.type === 'code'}
	<pre>{node.text}</pre>
{:else if node.type === 'button'}
	{@const call = node.onClick?.call}
	<Button size="sm" variant={node.primary ? 'primary' : 'secondary'} disabled={node.disabled || !call} onclick={() => call && use(call)}>{node.text}</Button>
{:else if node.type === 'input'}
	{@const call = node.onChange?.call}
	<label>
		<span>{node.label}</span>
		{#if (node.lines ?? 1) > 1}
			<textarea rows={node.lines} value={node.value} placeholder={node.placeholder} onchange={(e) => call && use(call, e.currentTarget.value)}></textarea>
		{:else}
			<input value={node.value} placeholder={node.placeholder} onchange={(e) => call && use(call, e.currentTarget.value)} />
		{/if}
	</label>
{:else if node.type === 'checkbox'}
	{@const call = node.onChange?.call}
	<label class="check"><input type="checkbox" checked={node.checked} onchange={(e) => call && use(call, e.currentTarget.checked)} /> {node.label}</label>
{:else if node.type === 'select'}
	{@const call = node.onChange?.call}
	<label>
		<span>{node.label}</span>
		<Select style="width: 100%" label={node.label} value={node.value} options={node.options.map((o) => ({ value: o.value, label: o.label }))} onchange={(v) => call && use(call, v)} />
	</label>
{:else if node.type === 'list'}
	{@const call = node.onClick?.call}
	<ul>
		{#each node.items as item, i (i)}
			<li>
				{#if call}<button type="button" onclick={() => use(call, i)}>{item.text}{#if item.detail}<small>{item.detail}</small>{/if}</button>{:else}{item.text}{#if item.detail}<small>{item.detail}</small>{/if}{/if}
			</li>
		{/each}
	</ul>
{:else if node.type === 'table'}
	<div class="scroll">
		<table>
			<thead><tr>{#each node.columns as c, i (i)}<th>{c}</th>{/each}</tr></thead>
			<tbody>{#each node.rows as row, i (i)}<tr>{#each row as cell, j (j)}<td>{cell}</td>{/each}</tr>{/each}</tbody>
		</table>
	</div>
{:else if node.type === 'image'}
	<img src={url} alt={node.alt} />
{:else if node.type === 'progress'}
	<progress max="1" value={node.value}></progress>
{:else}
	<hr />
{/if}

<style>
	.column,
	.row {
		display: flex;
		gap: var(--cc-space-2);
		min-width: 0;
	}
	.column {
		flex-direction: column;
		align-items: stretch;
	}
	.column > :global(.cc-button) {
		align-self: flex-start;
	}
	.row {
		flex-wrap: wrap;
		align-items: end;
	}
	h3,
	p {
		margin: 0;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
		user-select: text;
	}
	h3 {
		font-size: var(--cc-font-size-md);
		font-weight: var(--cc-font-weight-medium);
	}
	.subtle,
	small,
	label span {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	pre {
		margin: 0;
		padding: var(--cc-space-2);
		overflow: auto;
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		font-family: var(--cc-font-mono);
		user-select: text;
	}
	label {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.check {
		flex-direction: row;
		align-items: center;
		gap: var(--cc-space-2);
	}
	input:not([type='checkbox']),
	textarea {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		padding: var(--cc-space-1) var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		padding: 3px 0;
		overflow-wrap: anywhere;
	}
	li button {
		width: 100%;
		padding: 3px var(--cc-space-2);
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	li button:hover {
		background: var(--cc-bg-hover);
	}
	small {
		margin-left: var(--cc-space-2);
	}
	.scroll {
		overflow: auto;
	}
	table {
		border-collapse: collapse;
		user-select: text;
	}
	th,
	td {
		padding: 3px var(--cc-space-3) 3px 0;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		text-align: left;
	}
	img {
		max-width: 100%;
	}
	progress {
		width: 100%;
	}
	hr {
		width: 100%;
		margin: 0;
		border: none;
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
</style>

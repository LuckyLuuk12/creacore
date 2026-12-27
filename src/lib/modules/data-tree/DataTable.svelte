<script lang="ts">
	import { keepScroll } from '#lib/shell/keep-scroll.ts';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { inField } from '#lib/modules/text-files/edits.ts';
	import { isParent, toPlain, type Action, type DataNode, type Digits, type Plain } from './node';

	/** A list of objects with a column for each name. */
	interface Props {
		node: DataNode;
		name: string;
		locked: boolean;
		query: string;
		act: (action: Action) => boolean;
		read: (node: DataNode, text: string) => Plain | Digits;
		onclose: () => void;
		onkey?: (event: KeyboardEvent) => boolean;
	}
	let { node, name, locked, query, act, read, onclose, onkey }: Props = $props();

	const ROW = 26;
	const columns = $derived.by(() => {
		const seen = new Set<string>();
		for (const item of node.children!.slice(0, 2000)) for (const c of item.children ?? []) seen.add(String(c.key));
		return [...seen].slice(0, 200);
	});
	let sort = $state<{ column: string; down: boolean }>();
	const cell = (item: DataNode, column: string) => item.children?.find((c) => c.key === column);
	const shown = (c: DataNode | undefined) => (!c ? '' : isParent(c) ? JSON.stringify(toPlain(c)).slice(0, 200) : c.kind === 'null' ? '' : String(c.value));
	const items = $derived.by(() => {
		const q = query.trim().toLowerCase();
		let list = node.children!;
		if (q) list = list.filter((item) => item.children?.some((c) => shown(c).toLowerCase().includes(q)));
		if (!sort) return list;
		const { column, down } = sort;
		const collator = new Intl.Collator(undefined, { numeric: true });
		// Only how they are shown; the file keeps its order.
		return [...list].sort((a, b) => collator.compare(shown(cell(a, column)), shown(cell(b, column))) * (down ? -1 : 1));
	});
	let height = $state(400);
	let top = $state(0);
	const from = $derived(Math.max(0, Math.floor(top / ROW) - 10));
	const visible = $derived(items.slice(from, from + Math.ceil(height / ROW) + 20));

	const start = (field: HTMLInputElement | HTMLTextAreaElement) => {
		field.focus({ preventScroll: true });
		field.select();
	};
	let editing = $state<{ row: string | number; column: string; text: string }>();
	function edit(item: DataNode, column: string) {
		const c = cell(item, column);
		if (locked || (c && (isParent(c) || c.locked))) return;
		if (c?.kind === 'boolean') return void act({ do: 'set', node: c, value: !c.value });
		editing = { row: item.key!, column, text: shown(c) };
	}
	function finish(item: DataNode, keep = true) {
		const now = editing;
		editing = undefined;
		if (!now || !keep) return;
		const c = cell(item, now.column);
		if (now.text === shown(c)) return;
		if (c) act({ do: 'set', node: c, value: read(c, now.text) });
		else {
			// A new value is of the kind that the others in the column have.
			const like = node.children!.map((i) => cell(i, now.column)).find((o) => o && o.kind !== 'null');
			act({ do: 'add', parent: item, key: now.column, value: plain(read(like ?? { kind: 'string', from: 0, to: 0 }, now.text)) });
		}
	}
	const plain = (v: Plain | Digits): Plain => (typeof v === 'object' && v !== null && 'text' in v && Object.getPrototypeOf(v) !== Object.prototype ? Number(v.text) : (v as Plain));
	const by = (column: string) => (sort = sort?.column !== column ? { column, down: false } : sort.down ? undefined : { column, down: true });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="table" onkeydown={(e) => !inField(e) && onkey?.(e)}>
	<div class="bar">
		<IconButton icon={ArrowLeft} size={14} label="Back to the Tree" onclick={onclose} />
		<span>{name}</span><span class="dim">{items.length === node.children!.length ? items.length : `${items.length} of ${node.children!.length}`} rows</span>
		{#if !locked}<IconButton icon={Plus} size={14} label="Add Row" text="Add Row" display="both" onclick={() => act({ do: 'add', parent: node, value: Object.fromEntries((node.children!.at(-1)?.children ?? []).filter((c) => !isParent(c)).map((c) => [String(c.key), c.kind === 'number' ? 0 : c.kind === 'boolean' ? false : ''])), type: 'object' })} />{/if}
	</div>
	<div class="scroll" bind:clientHeight={height} {@attach keepScroll} onscroll={(e) => (top = e.currentTarget.scrollTop)}>
		<table>
			<thead>
				<tr><th class="number"></th>{#each columns as column (column)}<th aria-sort={sort?.column === column ? (sort.down ? 'descending' : 'ascending') : undefined}><button type="button" onclick={() => by(column)}>{column}{sort?.column === column ? (sort.down ? ' ▾' : ' ▴') : ''}</button></th>{/each}<th></th></tr>
			</thead>
			<tbody>
				{#if from}<tr style:height="{from * ROW}px"></tr>{/if}
				{#each visible as item (item.key)}
					<tr>
						<td class="number">{item.key}</td>
						{#each columns as column (column)}
							{@const c = cell(item, column)}
							<td class={c?.kind} class:missing={!c} title={shown(c)} ondblclick={() => edit(item, column)}>
								{#if editing?.row === item.key && editing?.column === column}
									<input {@attach start} aria-label={column} bind:value={editing!.text} onblur={() => finish(item)} onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') finish(item); if (e.key === 'Escape') finish(item, false); }} />
								{:else if c?.kind === 'boolean'}<input type="checkbox" checked={c.value === true} disabled={locked} aria-label={column} onclick={(e) => (e.preventDefault(), edit(item, column))} />
								{:else}{shown(c)}{/if}
							</td>
						{/each}
						<td class="last">{#if !locked}<IconButton icon={Trash} size={12} label="Delete Row" onclick={() => act({ do: 'remove', node: item })} />{/if}</td>
					</tr>
				{/each}
				{#if from + visible.length < items.length}<tr style:height="{(items.length - from - visible.length) * ROW}px"></tr>{/if}
			</tbody>
		</table>
	</div>
</div>

<style>
	.table {
		display: flex;
		flex-direction: column;
		height: 100%;
		font-size: var(--cc-font-size-sm);
	}
	.bar {
		display: flex;
		flex: none;
		align-items: center;
		gap: 8px;
		padding: 4px 8px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		font-size: var(--cc-font-size-xs);
	}
	.dim {
		color: var(--cc-fg-subtle);
	}
	.scroll {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}
	table {
		border-collapse: separate;
		border-spacing: 0;
	}
	th {
		position: sticky;
		top: 0;
		z-index: 1;
		background: var(--cc-bg-elevated);
		text-align: left;
	}
	th button {
		padding: 0;
		border: none;
		background: none;
		color: inherit;
		font: inherit;
		font-weight: var(--cc-font-weight-semibold);
	}
	th,
	td {
		max-width: 320px;
		height: 26px;
		padding: 0 8px;
		overflow: hidden;
		box-sizing: border-box;
		border-right: var(--cc-border-width) solid var(--cc-border);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	td {
		user-select: text;
	}
	td.number,
	th.number {
		color: var(--cc-fg-subtle);
		text-align: right;
	}
	.object,
	.array {
		color: var(--cc-fg-subtle);
	}
	.missing {
		background: color-mix(in srgb, var(--cc-fg) 3%, transparent);
	}
	td input:not([type='checkbox']) {
		width: 100%;
		min-width: 80px;
		height: 22px;
		margin: 0 -4px;
		padding: 0 3px;
		border: 1px solid var(--cc-accent);
		border-radius: 3px;
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
	}
	.last {
		border-right: none;
		opacity: 0;
	}
	tr:hover .last,
	.last:focus-within {
		opacity: 1;
	}
</style>

<script lang="ts">
	import Dices from '@lucide/svelte/icons/dices';
	import Gift from '@lucide/svelte/icons/gift';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { editText, undoKey } from '#lib/modules/text-files/edits.ts';
	import type { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
	import SplitEditor from '#lib/modules/text-files/SplitEditor.svelte';
	import type { EditorProps } from '#lib/workspace/registry/editor-registry.ts';
	import { withoutSpace, wordsOf } from './ids';
	import ItemPicture from './ItemPicture.svelte';
	import NameWarnings from './NameWarnings.svelte';
	import { chancesOf, childrenOf, countOf, entriesOf, entryName, entryType, extrasOf, isNew, poolsOf, readRange, renameEntry, roll, round, weightOf, withCount, writeRange, type Range } from './loot';
	import { formatOf, locate } from './pack';
	import { pickItem } from './pick';
	import { layout, type Json } from './recipe';

	/** What falls out of a chest, block or mob: pools with their items, weights and chances. */
	let { editor }: EditorProps = $props();
	const app = getApp();
	const model = $derived(editor.document.model as TextFileModel);
	const root = $derived(editor.document.resource && locate(editor.document.resource)?.root);
	const locked = $derived(model.readOnly || !model.loaded);
	let format = $state(121);
	$effect(() => {
		if (root) void formatOf(root).then((f) => (format = f));
	});

	let json = $state.raw<Json>();
	let error = $state<string>();
	$effect(() => {
		const { text, loaded } = model;
		if (!loaded) return;
		try {
			json = (text.trim() ? JSON.parse(text.replace(/^\uFEFF/, '')) : {}) as Json;
			error = undefined;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	});
	const pools = $derived(json ? poolsOf(json) : []);
	function change(next: Json[]) {
		if (locked || !json || error) return;
		rolled = undefined;
		editText(app, editor, layout(model.text, { ...json, pools: next }));
	}
	const setPool = (p: number, pool: Json | undefined) => change(pools.flatMap((old, i) => (i === p ? (pool ? [pool] : []) : [old])));
	const setEntry = (p: number, e: number, entry: Json | undefined) => setPool(p, { ...pools[p], entries: entriesOf(pools[p]!).flatMap((old, i) => (i === e ? (entry ? [entry] : []) : [old])) });
	const ask = (placeholder: string) => pickItem(app, { placeholder, tags: true, tables: true, nothing: 'Nothing', root });
	async function add(p: number) {
		const id = await ask('What it can give');
		if (id !== undefined) setPool(p, { ...pools[p], entries: [...entriesOf(pools[p]!), renameEntry({}, id, format)] });
	}
	async function swap(p: number, e: number) {
		const id = await ask('What it can give');
		if (id !== undefined) setEntry(p, e, renameEntry(entriesOf(pools[p]!)[e]!, id, format));
	}
	function setWeight(p: number, e: number, weight: number) {
		const { weight: _, ...entry } = entriesOf(pools[p]!)[e]!;
		setEntry(p, e, weight === 1 ? entry : { ...entry, weight });
	}
	const value = (event: Event, least = 0) => Math.min(1e6, Math.max(least, Number((event.currentTarget as HTMLInputElement).value) || 0));
	const nameOf = (entry: Json): string => {
		const type = entryType(entry);
		if (type === 'empty') return 'Nothing';
		const children = childrenOf(entry);
		if (children.length) return `${{ alternatives: 'First that fits', group: 'All of', sequence: 'One after another' }[type] ?? type}: ${children.map(nameOf).join(', ')}`;
		const name = entryName(entry);
		return type === 'loot_table' ? `From ${withoutSpace(name) || 'another table'}` : name ? wordsOf(name) : type.replace(/_/g, ' ');
	};
	let rolled = $state.raw<{ name: string; count: number }[]>();
</script>

{#snippet range(now: Range | undefined, label: string, set: (r: Range) => void)}
	{#if now}
		<span class="range">
			<input type="number" min="0" disabled={locked} aria-label="{label}, least" value={now.min} onchange={(e) => { const min = value(e); set({ min, max: now.max === now.min ? min : Math.max(min, now.max) }); }} />
			<span>to</span>
			<input type="number" min="0" disabled={locked} aria-label="{label}, most" value={now.max} onchange={(e) => { const max = value(e); set({ min: Math.min(now.min, max), max }); }} />
		</span>
	{:else}<span class="special" title="Given in another way: change it in the source">special</span>{/if}
{/snippet}

<SplitEditor {editor} id="loot" label="Loot Table Toolbar" viewIcon={Gift} viewLabel="Loot Table" edits>
	{#snippet tools()}<IconButton icon={Dices} size={15} label="Try It: Shows What Comes Out One Time" text="Try It" display="both" disabled={!pools.length || !!error} onclick={() => (rolled = roll(json!))} />{/snippet}
	{#snippet view()}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="loot" onkeydown={(e) => !(e.target as Element).closest('input') && undoKey(editor, e)}>
			<NameWarnings path={editor.document.resource} />
			{#if error}<EmptyState title="The loot table cannot be shown">There is a mistake in the source: {error}</EmptyState>
			{:else if json}
				{#if rolled}
					<div class="rolled">
						{#each rolled as r (r.name)}<span title={withoutSpace(r.name)}><ItemPicture id={r.name} size={24} />{wordsOf(r.name)}{r.count > 1 ? ` × ${r.count}` : ''}</span>{:else}<span>Nothing this time</span>{/each}
					</div>
				{/if}
				{#each pools as pool, p (p)}
					{@const chances = chancesOf(pool)}
					<section>
						<header>
							<b>Pool {p + 1}</b>
							<label title="How many times something is taken out of this pool">Rolls {@render range(readRange(pool.rolls), 'Rolls', (r) => setPool(p, { ...pool, rolls: writeRange(r) }))}</label>
							{#each extrasOf(pool) as extra, i (i)}<span class="extra">{extra}</span>{/each}
							<span class="space"></span>
							{#if !locked}<IconButton icon={Trash} size={14} label="Delete Pool" onclick={() => setPool(p, undefined)} />{/if}
						</header>
						<div class="rows">
							{#each entriesOf(pool) as entry, e (e)}
								{@const type = entryType(entry)}
								<div class="row">
									<button type="button" class="what" disabled={locked || childrenOf(entry).length > 0} title={entryName(entry) || undefined} onclick={() => swap(p, e)}>
										{#if type === 'item' || type === 'tag'}<ItemPicture id={entryName(entry)} size={24} />{:else}<span class="blank"></span>{/if}
										<span class="name">{nameOf(entry)}</span>
									</button>
									{#if type === 'item' || type === 'tag'}<span class="cell">{@render range(countOf(entry), 'Amount', (r) => setEntry(p, e, withCount(entry, r, isNew(json, format))))}</span>{/if}
									<label class="cell" title="An entry with weight 2 comes twice as often as one with weight 1">Weight<input type="number" min="1" disabled={locked} value={weightOf(entry)} onchange={(ev) => setWeight(p, e, value(ev, 1))} /></label>
									<span class="chance" title="Chance in each roll"><i style:width="{chances[e]! * 100}%"></i>{round(chances[e]! * 100)}%</span>
									{#each extrasOf(entry) as extra, i (i)}<span class="extra">{extra}</span>{/each}
									<span class="space"></span>
									{#if !locked}<IconButton icon={Trash} size={13} label="Delete" onclick={() => setEntry(p, e, undefined)} />{/if}
								</div>
							{/each}
							{#if !locked}<IconButton icon={Plus} size={14} label="Add Item" text="Add Item" display="both" onclick={() => add(p)} />{/if}
						</div>
					</section>
				{:else}<EmptyState title="Nothing comes out yet">A loot table has pools, and out of each pool come one or more items.</EmptyState>{/each}
				{#if !locked}<IconButton icon={Plus} size={14} label="Add Pool" text="Add Pool" display="both" onclick={() => change([...pools, { rolls: 1, entries: [] }])} />{/if}
			{/if}
		</div>
	{/snippet}
</SplitEditor>

<style>
	.loot {
		height: 100%;
		box-sizing: border-box;
		padding: 14px;
		overflow: auto;
		font-size: var(--cc-font-size-sm);
		container-type: inline-size;
	}
	section {
		margin-bottom: 14px;
		border: 1px solid var(--cc-border);
		border-radius: 8px;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
		padding: 6px 10px;
		border-bottom: 1px solid var(--cc-border);
		background: var(--cc-bg-panel);
		border-radius: 8px 8px 0 0;
	}
	header label,
	.cell {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.rows {
		padding: 6px 10px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		padding: 3px 0;
	}
	.what {
		display: flex;
		flex: 0 1 260px;
		align-items: center;
		gap: 8px;
		min-width: 150px;
		padding: 3px 6px;
		border: 1px solid transparent;
		border-radius: 5px;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		text-align: left;
	}
	.what:hover:not(:disabled) {
		border-color: var(--cc-border-strong);
		background: var(--cc-bg-hover);
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.blank {
		flex: none;
		width: 24px;
		height: 24px;
		border: 1px dashed var(--cc-border-strong);
		border-radius: 4px;
		box-sizing: border-box;
	}
	.range {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--cc-fg-subtle);
	}
	input {
		width: 52px;
		height: 24px;
		padding: 0 5px;
		border: 1px solid var(--cc-border-strong);
		border-radius: 4px;
		background: var(--cc-bg-input);
		color: var(--cc-fg);
	}
	.chance {
		position: relative;
		width: 64px;
		padding: 2px 6px;
		overflow: hidden;
		border-radius: 4px;
		background: var(--cc-bg-input);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
	}
	.chance i {
		position: absolute;
		inset: 0 auto 0 0;
		background: color-mix(in srgb, var(--cc-accent) 30%, transparent);
	}
	.extra {
		padding: 1px 7px;
		border-radius: 9px;
		background: var(--cc-bg-active);
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	/* Where a row takes more lines, its Delete stays at the top right instead of getting a line. */
	@container (max-width: 520px) {
		.row,
		header {
			position: relative;
			padding-right: 34px;
		}
		.space {
			display: none;
		}
		.space + :global(button) {
			position: absolute;
			top: 6px;
			right: 4px;
		}
	}
	.special {
		font-style: italic;
	}
	.space {
		flex: 1;
	}
	.rolled {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 16px;
		margin-bottom: 14px;
		padding: 8px 10px;
		border: 1px solid var(--cc-accent);
		border-radius: 8px;
	}
	.rolled span {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
</style>

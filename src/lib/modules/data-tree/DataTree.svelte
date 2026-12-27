<script lang="ts" module>
	import { keepScroll } from '#lib/shell/keep-scroll.ts';
	import type { Plain } from './node';
	/** A kind of value that can be added. */
	export interface ValueType {
		id: string;
		label: string;
		value: Plain;
	}
	export const PLAIN_TYPES: ValueType[] = [
		{ id: 'string', label: 'Text', value: '' },
		{ id: 'number', label: 'Number', value: 0 },
		{ id: 'boolean', label: 'Yes or No', value: false },
		{ id: 'object', label: 'Object', value: {} },
		{ id: 'array', label: 'List', value: [] },
		{ id: 'null', label: 'Empty', value: null }
	];
</script>

<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ClipboardCopy from '@lucide/svelte/icons/clipboard-copy';
	import Copy from '@lucide/svelte/icons/copy';
	import Plus from '@lucide/svelte/icons/plus';
	import Table from '@lucide/svelte/icons/table-2';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { tick } from 'svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import { inField } from '#lib/modules/text-files/edits.ts';
	import DataTable from './DataTable.svelte';
	import { find, freeKey, isParent, pathOf, pathText, typedValue, type Action, type DataNode, type Digits } from './node';

	interface Props {
		root: DataNode;
		locked: boolean;
		query?: string;
		/** Makes a change; returns false when it could not. */
		act: (action: Action) => boolean;
		types?: ValueType[];
		/** Which kinds a list takes; all of them unless it says so. */
		typesIn?: (parent: DataNode) => ValueType[];
		typeName?: (node: DataNode) => string;
		/** What typed text becomes. */
		read?: (node: DataNode, text: string) => Plain | Digits;
		onkey?: (event: KeyboardEvent) => boolean;
		/** Follows the selection in the source. */
		onselect?: (node: DataNode) => void;
	}
	let { root, locked, query = '', act, types = PLAIN_TYPES, typesIn, typeName, read = (node, text) => typedValue(node.kind, text), onkey, onselect }: Props = $props();

	const ROW = 24;
	const id = (node: DataNode) => JSON.stringify(pathOf(node));
	let toggled = $state.raw<ReadonlyMap<string, boolean>>(new Map());
	/** Small data shows open; in large data only the top does. */
	const openDepth = $derived.by(() => {
		let depth = 0;
		for (let level: DataNode[] = [root], seen = 0; level.length; depth++) {
			level = level.flatMap((n) => n.children ?? []);
			seen += level.length;
			if (seen > 150) break;
		}
		return Math.max(1, depth);
	});

	const matches = $derived.by(() => {
		const q = query.trim().toLowerCase();
		if (!q) return undefined;
		const hits = new Set<DataNode>();
		const shown = new Set<DataNode>();
		const walk = (n: DataNode) => {
			if ((typeof n.key === 'string' && n.key.toLowerCase().includes(q)) || (!isParent(n) && String(n.value).toLowerCase().includes(q))) {
				hits.add(n);
				for (let p: DataNode | undefined = n; p && !shown.has(p); p = p.parent) shown.add(p);
			}
			n.children?.forEach(walk);
		};
		walk(root);
		return { hits, shown };
	});
	const rows = $derived.by(() => {
		const out: { node: DataNode; depth: number; open: boolean; id: string }[] = [];
		const walk = (node: DataNode, depth: number, path: string) => {
			if (matches && !matches.shown.has(node)) return;
			const parent = isParent(node);
			const open = parent && (toggled.get(path) ?? (matches ? node.children!.some((c) => matches.shown.has(c)) : depth < openDepth));
			out.push({ node, depth, open, id: path });
			if (open) for (const child of node.children!) walk(child, depth + 1, `${path.slice(0, -1)}${path === '[]' ? '' : ','}${JSON.stringify(child.key)}]`);
		};
		walk(root, 0, '[]');
		return out;
	});

	let selected = $state<string>('[]');
	const at = $derived(rows.findIndex((r) => r.id === selected));
	const current = $derived(rows[at]);
	let list = $state<HTMLDivElement>();
	let height = $state(400);
	let top = $state(0);
	const from = $derived(Math.max(0, Math.floor(top / ROW) - 10));
	const visible = $derived(rows.slice(from, from + Math.ceil(height / ROW) + 20));

	function select(row: (typeof rows)[number] | undefined) {
		if (!row) return;
		selected = row.id;
		onselect?.(row.node);
		const y = rows.indexOf(row) * ROW;
		if (!list) return;
		if (y < list.scrollTop) list.scrollTop = y;
		else if (y + ROW > list.scrollTop + height) list.scrollTop = y + ROW - height;
	}
	function toggle(row: (typeof rows)[number], deep = false) {
		const next = new Map(toggled);
		const open = !row.open;
		next.set(row.id, open);
		if (deep) {
			const walk = (n: DataNode) => n.children?.forEach((c) => isParent(c) && (next.set(id(c), open), walk(c)));
			walk(row.node);
		}
		toggled = next;
	}

	const start = (field: HTMLInputElement | HTMLTextAreaElement) => {
		field.focus({ preventScroll: true });
		field.select();
	};
	let editing = $state<{ id: string; part: 'key' | 'value'; text: string }>();
	/** The first line is shown; long text is changed in a larger field. */
	const edit = (row: (typeof rows)[number], part: 'key' | 'value') => {
		const { node } = row;
		if (locked || node.locked || (part === 'value' ? isParent(node) : typeof node.key !== 'string' || node.keyFrom === undefined)) return;
		if (part === 'value' && node.kind === 'boolean') return void act({ do: 'set', node, value: !node.value });
		editing = { id: row.id, part, text: part === 'key' ? String(node.key) : node.kind === 'null' ? '' : String(node.value) };
	};
	function finish(row: (typeof rows)[number], keep = true) {
		const now = editing;
		if (!now) return;
		editing = undefined;
		const { node } = row;
		if (keep && now.part === 'key' && now.text !== node.key) {
			if (node.parent!.children!.some((c) => c.key === now.text)) return;
			if (act({ do: 'rename', node, key: now.text })) selected = JSON.stringify([...pathOf(node).slice(0, -1), now.text]);
		} else if (keep && now.part === 'value' && now.text !== String(node.value ?? '')) act({ do: 'set', node, value: read(node, now.text) });
		list?.focus({ preventScroll: true });
	}

	async function add(parent: DataNode, type: ValueType) {
		const key = parent.kind === 'object' ? freeKey(parent) : undefined;
		// A list of objects goes on with the names that it has.
		const like = parent.kind === 'array' && type.id === 'object' ? parent.children!.find((c) => c.kind === 'object') : undefined;
		const value = like ? Object.fromEntries(like.children!.filter((c) => !isParent(c)).map((c) => [String(c.key), c.kind === 'number' ? 0 : c.kind === 'boolean' ? false : c.kind === 'null' ? null : ''])) : type.value;
		const path = id(parent);
		if (!act({ do: 'add', parent, key, value, type: type.id })) return;
		toggled = new Map(toggled).set(path, true);
		await tick();
		const parentNow = find(root, JSON.parse(path) as (string | number)[]);
		const made = key === undefined ? parentNow?.children?.at(-1) : parentNow?.children?.find((c) => c.key === key);
		const row = made && rows.find((r) => r.node === made);
		if (!row) return;
		select(row);
		edit(row, key === undefined ? 'value' : 'key');
	}
	const kinds = (parent: DataNode) => typesIn?.(parent) ?? types;
	function remove(row: (typeof rows)[number]) {
		if (locked || !row.node.parent) return;
		const index = rows.indexOf(row);
		if (act({ do: 'remove', node: row.node })) void tick().then(() => select(rows[Math.min(index, rows.length - 1)]));
	}

	function key(event: KeyboardEvent) {
		if (inField(event)) return;
		if (onkey?.(event)) return;
		if (!current || event.altKey) return;
		if (event.ctrlKey || event.metaKey) {
			if (event.key.toLowerCase() !== 'd' || locked || !current.node.parent) return;
			event.preventDefault();
			event.stopPropagation();
			return void act({ do: 'duplicate', node: current.node });
		}
		switch (event.key) {
			case 'ArrowDown':
				select(rows[at + 1]);
				break;
			case 'ArrowUp':
				select(rows[at - 1]);
				break;
			case 'PageDown':
				select(rows[Math.min(rows.length - 1, at + Math.floor(height / ROW))]);
				break;
			case 'PageUp':
				select(rows[Math.max(0, at - Math.floor(height / ROW))]);
				break;
			case 'Home':
				select(rows[0]);
				break;
			case 'End':
				select(rows.at(-1));
				break;
			case 'ArrowRight':
				if (isParent(current.node) && !current.open) toggle(current);
				else if (isParent(current.node)) select(rows[at + 1]);
				break;
			case 'ArrowLeft':
				if (current.open) toggle(current);
				else select(rows.find((r) => r.node === current.node.parent));
				break;
			case 'Enter':
				if (isParent(current.node)) toggle(current);
				else edit(current, 'value');
				break;
			case ' ':
				if (current.node.kind === 'boolean') edit(current, 'value');
				break;
			case 'F2':
				edit(current, 'key');
				break;
			case 'Delete':
				remove(current);
				break;
			default:
				return;
		}
		event.preventDefault();
		event.stopPropagation();
	}

	const NAMES: Record<string, string> = { object: 'object', array: 'list', string: 'text', number: 'number', boolean: 'yes/no', null: 'empty', date: 'date', alias: 'link' };
	const summary = (node: DataNode) => {
		const n = node.children!.length;
		return node.kind === 'array' ? `${n} ${n === 1 ? 'item' : 'items'}` : n ? `${n} ${n === 1 ? 'value' : 'values'}` : 'empty';
	};
	const isTable = (node: DataNode) => node.kind === 'array' && node.children!.length > 0 && node.children!.slice(0, 50).every((c) => c.kind === 'object');
	const hex = (node: DataNode) => (node.kind === 'string' && /^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(String(node.value)) ? String(node.value) : undefined);

	let table = $state<string>();
	const shownTable = $derived(table === undefined ? undefined : find(root, JSON.parse(table) as (string | number)[]));
</script>

{#if shownTable && isTable(shownTable)}
	<DataTable node={shownTable} name={pathText(shownTable) || 'List'} {locked} {query} {act} {read} onclose={() => (table = undefined)} {onkey} />
{:else}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="tree" role="tree" aria-label="Data" tabindex="0" bind:this={list} bind:clientHeight={height} {@attach keepScroll} onscroll={() => (top = list!.scrollTop)} onkeydown={key}>
		<div class="all" style:height="{rows.length * ROW}px">
			{#each visible as row, i (row.id)}
				{@const { node } = row}
				{@const isSelected = row.id === selected}
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div class="row" class:selected={isSelected} class:hit={matches?.hits.has(node)} style:top="{(from + i) * ROW}px" style:padding-left="{6 + row.depth * 16}px" role="treeitem" aria-selected={isSelected} aria-level={row.depth + 1} aria-expanded={isParent(node) ? row.open : undefined} tabindex="-1" onclick={() => (select(row), editing || list?.focus({ preventScroll: true }))} ondblclick={(e) => !(e.target as Element).closest('button, input, textarea') && (isParent(node) ? toggle(row) : edit(row, (e.target as Element).closest('.key') ? 'key' : 'value'))}>
					{#if isParent(node)}<button type="button" class="fold" tabindex="-1" aria-label={row.open ? 'Fold' : 'Unfold'} title="Alt: with all that is in it" onclick={(e) => toggle(row, e.altKey)}>{#if row.open}<ChevronDown size={13} />{:else}<ChevronRight size={13} />{/if}</button>{:else}<span class="fold"></span>{/if}
					{#if editing?.id === row.id && editing.part === 'key'}
						<input class="edit name" {@attach start} aria-label="Name" bind:value={editing.text} onblur={() => finish(row)} onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') finish(row); if (e.key === 'Escape') finish(row, false); }} />
					{:else if node.parent}<span class="key" class:index={typeof node.key === 'number'}>{node.key}</span><span class="colon">:</span>{:else}<span class="key top">{node.kind === 'array' ? 'List' : 'Data'}</span>{/if}
					{#if editing?.id === row.id && editing.part === 'value'}
						{#if editing.text.includes('\n') || editing.text.length > 120}<textarea class="edit long" {@attach start} aria-label="Value" bind:value={editing.text} onblur={() => finish(row)} onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) finish(row); if (e.key === 'Escape') finish(row, false); }}></textarea>
						{:else}<input class="edit" {@attach start} aria-label="Value" bind:value={editing.text} onblur={() => finish(row)} onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter') finish(row); if (e.key === 'Escape') finish(row, false); }} />{/if}
					{:else if isParent(node)}<span class="count">{summary(node)}</span>
					{:else}
						{#if node.kind === 'boolean'}<input type="checkbox" checked={node.value === true} disabled={locked} tabindex="-1" aria-label={String(node.key)} onclick={(e) => (e.preventDefault(), edit(row, 'value'))} />{/if}
						{#if hex(node)}<span class="swatch" style:background={hex(node)}></span>{/if}
						<span class="value {node.kind}">{node.kind === 'null' ? 'empty' : node.value === '' ? '""' : String(node.value).slice(0, 400)}</span>
					{/if}
					<span class="space"></span>
					{#if isSelected && !editing}
						<span class="actions">
							{#if isTable(node)}<IconButton icon={Table} size={13} label="Show as Table" text="Table" display="both" onclick={() => (table = row.id)} />{/if}
							{#if !locked}
								{#if isParent(node) && !node.locked && kinds(node).length}<Select small label="Add" value="" placeholder="Add…" options={kinds(node).map((t) => ({ value: t.id, label: t.label }))} onchange={(t) => add(node, kinds(node).find((k) => k.id === t)!)} />
								{:else if !node.locked && node.parent && types === PLAIN_TYPES}<Select small label="Kind" value={node.kind} options={[...types.map((t) => ({ value: t.id, label: t.label })), ...(types.some((t) => t.id === node.kind) ? [] : [{ value: node.kind as string, label: NAMES[node.kind]! }])]} onchange={(t) => act({ do: 'set', node, value: t === 'string' ? String(node.value ?? '') : t === 'number' ? Number(node.value) || 0 : types.find((k) => k.id === t)!.value })} />{/if}
								{#if node.parent}
									<IconButton icon={Copy} size={13} label="Duplicate" shortcut="Ctrl+D" onclick={() => act({ do: 'duplicate', node })} />
									<IconButton icon={Trash} size={13} label="Delete" shortcut="Delete" onclick={() => remove(row)} />
								{/if}
							{/if}
							{#if node.parent}<IconButton icon={ClipboardCopy} size={13} label="Copy Path" onclick={() => navigator.clipboard.writeText(pathText(node))} />{/if}
						</span>
					{:else}<span class="type">{typeName?.(node) ?? NAMES[node.kind]}</span>{/if}
				</div>
			{/each}
		</div>
		{#if matches && !matches.hits.size}<p class="none">Nothing found.</p>{/if}
	</div>
{/if}

<style>
	.tree {
		position: relative;
		height: 100%;
		overflow: auto;
		outline: none;
		font-size: var(--cc-font-size-sm);
	}
	.all {
		position: relative;
	}
	.row {
		display: flex;
		position: absolute;
		right: 0;
		left: 0;
		align-items: center;
		gap: 4px;
		height: 24px;
		padding-right: 8px;
		box-sizing: border-box;
		cursor: default;
		white-space: nowrap;
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.row.selected {
		background: color-mix(in srgb, var(--cc-accent) 16%, transparent);
	}
	.tree:focus-within .row.selected {
		background: color-mix(in srgb, var(--cc-accent) 26%, transparent);
	}
	.row.hit .key,
	.row.hit .value {
		text-decoration: underline;
		text-decoration-color: var(--cc-accent);
		text-underline-offset: 3px;
	}
	.fold {
		display: grid;
		flex: none;
		place-items: center;
		width: 16px;
		height: 20px;
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-fg-subtle);
	}
	.key {
		flex: none;
		max-width: 50%;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.key.index,
	.key.top,
	.colon,
	.count,
	.type {
		color: var(--cc-fg-subtle);
	}
	.value {
		overflow: hidden;
		font-family: var(--cc-font-mono);
		text-overflow: ellipsis;
		user-select: text;
	}
	.value.string {
		color: var(--cc-syntax-string, #98c379);
	}
	.value.number,
	.value.date {
		color: var(--cc-syntax-number, #d19a66);
	}
	.value.boolean,
	.value.null,
	.value.alias {
		color: var(--cc-syntax-keyword, #c678dd);
	}
	.space {
		flex: 1;
	}
	.type {
		font-size: var(--cc-font-size-xs);
		opacity: 0.7;
	}
	.actions {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 2px;
		font-size: var(--cc-font-size-xs);
	}
	.swatch {
		flex: none;
		width: 12px;
		height: 12px;
		border: 1px solid var(--cc-border-strong);
		border-radius: 2px;
	}
	.edit {
		flex: 1;
		min-width: 60px;
		height: 20px;
		padding: 0 4px;
		border: 1px solid var(--cc-accent);
		border-radius: 3px;
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
	}
	.edit.name {
		flex: 0 1 200px;
	}
	.edit.long {
		z-index: 2;
		align-self: flex-start;
		height: 160px;
		padding: 4px;
		resize: vertical;
	}
	input[type='checkbox'] {
		margin: 0;
	}
	.none {
		padding: 16px;
		color: var(--cc-fg-subtle);
	}
</style>

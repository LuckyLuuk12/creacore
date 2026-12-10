<script lang="ts">
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Box from '@lucide/svelte/icons/box';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Folder from '@lucide/svelte/icons/folder';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import Plus from '@lucide/svelte/icons/plus';
	import Shapes from '@lucide/svelte/icons/shapes';
	import { MARKER_COLORS } from '../scene/build';
	import type { BlockModel } from '../model.svelte';

	/** The model's elements and groups as a tree: select, hide, rename, drag to reorder or regroup. */
	let { model }: { model: BlockModel } = $props();

	let collapsed = $state(new Set<string>());
	let renaming = $state<string | undefined>(undefined);
	let dragged: string[] = [];
	let dropAt = $state<{ id: string; where: 'before' | 'into' } | undefined>(undefined);

	interface Row {
		id: string;
		depth: number;
		name: string;
		kind: 'group' | 'cube' | 'mesh' | 'marker';
		visible: boolean;
		color: number;
		open: boolean;
		hasChildren: boolean;
	}

	const rows = $derived.by(() => {
		const d = model.data;
		const out: Row[] = [];
		if (!d) return out;
		const walk = (ids: string[], depth: number) => {
			for (const id of ids) {
				const g = d.groups[id];
				const e = d.elements[id];
				if (g) {
					const open = !collapsed.has(id);
					out.push({ id, depth, name: g.name, kind: 'group', visible: g.visible, color: g.color, open, hasChildren: g.children.length > 0 });
					if (open) walk(g.children, depth + 1);
				} else if (e) out.push({ id, depth, name: e.name, kind: e.kind, visible: e.visible, color: e.color, open: false, hasChildren: false });
			}
		};
		walk(d.root, 0);
		return out;
	});

	function select(event: MouseEvent, id: string) {
		if (event.shiftKey && model.selection.length) {
			const ids = rows.map((r) => r.id);
			const a = ids.indexOf(model.selection.at(-1)!);
			const b = ids.indexOf(id);
			model.selection = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
		} else if (event.ctrlKey || event.metaKey) model.selection = model.selection.includes(id) ? model.selection.filter((s) => s !== id) : [...model.selection, id];
		else model.selection = [id];
	}

	function toggle(id: string) {
		const next = new Set(collapsed);
		if (!next.delete(id)) next.add(id);
		collapsed = next;
	}

	function finishRename(id: string, value: string) {
		renaming = undefined;
		const name = value.trim();
		const current = model.data?.elements[id]?.name ?? model.data?.groups[id]?.name;
		if (name && name !== current) model.rename(id, name);
	}

	function onDragStart(event: DragEvent, id: string) {
		dragged = model.selection.includes(id) ? model.selection : [id];
		event.dataTransfer?.setData('text/plain', id);
		if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
	}

	function onDragOver(event: DragEvent, row: Row) {
		if (!dragged.length || dragged.includes(row.id)) return;
		event.preventDefault();
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const y = (event.clientY - rect.top) / rect.height;
		dropAt = { id: row.id, where: row.kind === 'group' && y > 0.3 ? 'into' : 'before' };
	}

	function onDrop(event: DragEvent) {
		event.preventDefault();
		const target = dropAt;
		dropAt = undefined;
		const d = model.data;
		if (!target || !d) return;
		if (target.where === 'into') model.move(dragged, target.id);
		else {
			const parent = Object.values(d.groups).find((g) => g.children.includes(target.id));
			model.move(dragged, parent?.uuid, target.id);
		}
		dragged = [];
	}

	function onDropEnd(event: DragEvent) {
		// Dropped below every row: to the end of the top level.
		if (!dragged.length) return;
		event.preventDefault();
		model.move(dragged, undefined);
		dragged = [];
		dropAt = undefined;
	}

	const ICONS = { group: Folder, cube: Box, mesh: Shapes, marker: MapPin };
</script>

<section class="outliner" aria-label="Outliner">
	<header>
		<span class="title">Outliner</span>
		<IconButton icon={Plus} label="Add Cube" size={14} onclick={() => model.addCube()} />
		<IconButton icon={FolderPlus} label="Add Group" size={14} onclick={() => model.addGroup()} />
	</header>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="rows" role="tree" tabindex="-1" aria-multiselectable="true" ondragover={(e) => dragged.length && e.preventDefault()} ondrop={onDropEnd}>
		{#each rows as row (row.id)}
			{@const Icon = ICONS[row.kind]}
			<div
				class="row"
				class:selected={model.selection.includes(row.id)}
				class:hidden={!row.visible}
				class:drop-before={dropAt?.id === row.id && dropAt.where === 'before'}
				class:drop-into={dropAt?.id === row.id && dropAt.where === 'into'}
				style:padding-left="{6 + row.depth * 14}px"
				role="treeitem"
				aria-selected={model.selection.includes(row.id)}
				aria-expanded={row.kind === 'group' ? row.open : undefined}
				tabindex="-1"
				draggable={renaming !== row.id}
				onclick={(e) => select(e, row.id)}
				ondblclick={() => (renaming = row.id)}
				onkeydown={(e) => e.key === 'F2' && (renaming = row.id)}
				ondragstart={(e) => onDragStart(e, row.id)}
				ondragover={(e) => onDragOver(e, row)}
				ondragleave={() => (dropAt = undefined)}
				ondrop={(e) => {
					e.stopPropagation();
					onDrop(e);
				}}
			>
				{#if row.kind === 'group'}
					<button type="button" class="twisty" aria-label={row.open ? 'Collapse' : 'Expand'} onclick={(e) => (e.stopPropagation(), toggle(row.id))}>
						{#if row.hasChildren}
							{#if row.open}<ChevronDown size={12} />{:else}<ChevronRight size={12} />{/if}
						{/if}
					</button>
				{:else}
					<span class="twisty"></span>
				{/if}
				<span class="icon" style:color={MARKER_COLORS[row.color % 8]}><Icon size={13} /></span>
				{#if renaming === row.id}
					<!-- svelte-ignore a11y_autofocus -->
					<input
						class="rename"
						value={row.name}
						autofocus
						onclick={(e) => e.stopPropagation()}
						onblur={(e) => finishRename(row.id, e.currentTarget.value)}
						onkeydown={(e) => {
							e.stopPropagation();
							if (e.key === 'Enter') e.currentTarget.blur();
							if (e.key === 'Escape') renaming = undefined;
						}}
					/>
				{:else}
					<span class="name">{row.name}</span>
				{/if}
				<button type="button" class="eye" aria-label={row.visible ? `Hide ${row.name}` : `Show ${row.name}`} onclick={(e) => (e.stopPropagation(), model.toggleVisible(row.id))}>
					{#if row.visible}<Eye size={13} />{:else}<EyeOff size={13} />{/if}
				</button>
			</div>
		{:else}
			<p class="empty">No elements yet. Add a cube to start.</p>
		{/each}
	</div>
</section>

<style>
	.outliner {
		display: flex;
		flex-direction: column;
		min-height: 0;
		flex: 1;
	}
	header {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 2px 6px 2px 10px;
		border-bottom: 1px solid var(--cc-border);
	}
	.title {
		flex: 1;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.rows {
		flex: 1;
		overflow: auto;
		padding: 2px 0 24px;
		outline: none;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 24px;
		padding-right: 4px;
		cursor: default;
		user-select: none;
		font-size: var(--cc-font-size-sm);
		border-top: 2px solid transparent;
	}
	.row:hover {
		background: var(--cc-bg-hover);
	}
	.row.selected {
		background: var(--cc-accent-muted);
		color: var(--cc-fg);
	}
	.row.hidden .name,
	.row.hidden .icon {
		opacity: 0.45;
	}
	.row.drop-before {
		border-top-color: var(--cc-accent);
	}
	.row.drop-into {
		outline: 1px solid var(--cc-accent);
		outline-offset: -1px;
	}
	.twisty {
		display: grid;
		place-items: center;
		width: 14px;
		height: 14px;
		padding: 0;
		border: none;
		background: none;
		color: var(--cc-fg-muted);
		flex: none;
	}
	.icon {
		display: grid;
		place-items: center;
		flex: none;
	}
	.name {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rename {
		flex: 1;
		min-width: 0;
		height: 20px;
		padding: 0 4px;
		border: 1px solid var(--cc-accent);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, var(--cc-bg-editor));
		color: var(--cc-fg);
		font: inherit;
	}
	.eye {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: none;
		color: var(--cc-fg-muted);
		opacity: 0;
	}
	.row:hover .eye,
	.row.hidden .eye,
	.eye:focus-visible {
		opacity: 1;
	}
	.eye:hover {
		color: var(--cc-fg);
		background: var(--cc-bg-hover);
	}
	.empty {
		margin: 12px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-sm);
	}
</style>

<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Check from '@lucide/svelte/icons/check';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Pencil from '@lucide/svelte/icons/pencil';
	import FoldHorizontal from '@lucide/svelte/icons/fold-horizontal';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { DropdownMenu } from 'bits-ui';
	import { COLORS, type Column } from './columns';

	interface Props {
		column: Column;
		first: boolean;
		last: boolean;
		only: boolean;
		onchange: (changes: Partial<Column>) => void;
		onmove: (by: -1 | 1) => void;
		onrename: () => void;
		onremove: () => void;
	}
	let { column, first, last, only, onchange, onmove, onrename, onremove }: Props = $props();
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger class="cc-column-menu" title="Change this column" aria-label="Change {column.name}"><Ellipsis size={14} /></DropdownMenu.Trigger>
	<DropdownMenu.Portal>
		<DropdownMenu.Content class="cc-menu-content" align="end" sideOffset={2} onCloseAutoFocus={(e) => e.preventDefault()}>
			<div class="cc-column-colors">
				{#each COLORS as color (color)}
					<DropdownMenu.Item class="cc-column-color" aria-label="Color {color}" onSelect={() => onchange({ color })}><span style:background={color}>{#if color === column.color}<Check size={11} />{/if}</span></DropdownMenu.Item>
				{/each}
			</div>
			<DropdownMenu.Separator class="cc-menu-separator" />
			<DropdownMenu.Item class="cc-menu-item" onSelect={onrename}><span class="cc-menu-check"><Pencil size={13} /></span><span class="cc-menu-label">Rename</span></DropdownMenu.Item>
			<DropdownMenu.Item class="cc-menu-item" onSelect={() => onchange({ folded: true })}><span class="cc-menu-check"><FoldHorizontal size={13} /></span><span class="cc-menu-label">Fold</span></DropdownMenu.Item>
			<DropdownMenu.Item class="cc-menu-item" disabled={first} onSelect={() => onmove(-1)}><span class="cc-menu-check"><ArrowLeft size={13} /></span><span class="cc-menu-label">Move Left</span></DropdownMenu.Item>
			<DropdownMenu.Item class="cc-menu-item" disabled={last} onSelect={() => onmove(1)}><span class="cc-menu-check"><ArrowRight size={13} /></span><span class="cc-menu-label">Move Right</span></DropdownMenu.Item>
			<DropdownMenu.CheckboxItem class="cc-menu-item" checked={!!column.done} disabled={column.status === 'x'} onCheckedChange={(done) => onchange({ done })}>
				{#snippet children({ checked })}<span class="cc-menu-check">{#if checked}<Check size={13} />{/if}</span><span class="cc-menu-label">Its Tasks Are Finished</span>{/snippet}
			</DropdownMenu.CheckboxItem>
			<DropdownMenu.Separator class="cc-menu-separator" />
			<DropdownMenu.Item class="cc-menu-item" disabled={only} onSelect={onremove}><span class="cc-menu-check"><Trash size={13} /></span><span class="cc-menu-label">Take Off the Board</span></DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Portal>
</DropdownMenu.Root>

<style>
	:global {
		.cc-column-menu {
			display: grid;
			flex: none;
			place-items: center;
			width: 22px;
			height: 22px;
			border: none;
			border-radius: var(--cc-radius-sm);
			background: transparent;
			color: var(--cc-fg-subtle);
		}
		.cc-column-menu:hover,
		.cc-column-menu[data-state='open'] {
			background: var(--cc-bg-hover);
			color: var(--cc-fg);
		}
		.cc-column-colors {
			display: flex;
			justify-content: space-between;
			padding: 4px;
		}
		.cc-column-color {
			padding: 2px;
			border-radius: 50%;
			outline: none;
		}
		.cc-column-color[data-highlighted] {
			background: var(--cc-bg-active);
		}
		.cc-column-color span {
			display: grid;
			place-items: center;
			width: 17px;
			height: 17px;
			border-radius: 50%;
			color: #fff;
		}
	}
</style>

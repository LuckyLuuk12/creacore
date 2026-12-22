<script lang="ts" generics="T extends CustomizableItem">
	import type { Snippet } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';
	import type { CustomizableItem } from '#lib/core/customization/customization-service.ts';
	import { dragState, ITEM_MIME } from './drag';
	import Space from './Space.svelte';

	/**
	 * Renders the visible items of one zone and lets the user drag them to a
	 * new position, within this zone or into another zone of the same group.
	 */
	let {
		zone,
		group,
		items,
		item,
		orientation = 'horizontal',
		class: className = '',
		draggable = true
	}: {
		zone: string;
		group: string;
		items: T[];
		item: Snippet<[T]>;
		orientation?: 'horizontal' | 'vertical';
		class?: string;
		draggable?: boolean;
	} = $props();

	const app = getApp();
	let container: HTMLElement;
	/** Index the dragged item would be inserted at, or -1 when not over this zone. */
	let dropIndex = $state(-1);

	function accepts(event: DragEvent): boolean {
		const dragged = dragState.current;
		return !!dragged && dragged.group === group && !!event.dataTransfer?.types.includes(ITEM_MIME);
	}

	function indexAt(event: DragEvent): number {
		const elements = [...container.querySelectorAll<HTMLElement>(':scope > [data-item-id]')];
		for (let i = 0; i < elements.length; i++) {
			const rect = elements[i]!.getBoundingClientRect();
			const middle = orientation === 'horizontal' ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
			if ((orientation === 'horizontal' ? event.clientX : event.clientY) < middle) return i;
		}
		return elements.length;
	}

	function onDragStart(event: DragEvent, id: string) {
		if (!event.dataTransfer) return;
		event.dataTransfer.setData(ITEM_MIME, id);
		event.dataTransfer.effectAllowed = 'move';
		dragState.start({ id, group });
	}

	function onDragOver(event: DragEvent) {
		if (!accepts(event)) return;
		event.preventDefault();
		event.dataTransfer!.dropEffect = 'move';
		dropIndex = indexAt(event);
	}

	function onDrop(event: DragEvent) {
		if (!accepts(event)) return;
		event.preventDefault();
		const id = dragState.current!.id;
		const before = items[indexAt(event)]?.id;
		dropIndex = -1;
		dragState.end();
		app.customization.move(id, zone, before === id ? items[indexAt(event) + 1]?.id : before);
	}

	function onDragLeave(event: DragEvent) {
		if (!container.contains(event.relatedTarget as Node | null)) dropIndex = -1;
	}
</script>

<div
	bind:this={container}
	class="cc-zone {className}"
	class:vertical={orientation === 'vertical'}
	class:drop-target={dropIndex >= 0}
	data-zone={zone}
	role="group"
	ondragover={onDragOver}
	ondrop={onDrop}
	ondragleave={onDragLeave}
>
	{#each items as entry, index (entry.id)}
		<div
			class="cc-zone-item"
			class:insert-before={dropIndex === index}
			class:insert-after={dropIndex === items.length && index === items.length - 1}
			data-item-id={entry.id}
			draggable={draggable}
			role="presentation"
			ondragstart={(e) => onDragStart(e, entry.id)}
			ondragend={() => {
				dropIndex = -1;
				dragState.end();
			}}
		>
			{#if entry.space}<Space item={entry} {orientation} />{:else}{@render item(entry)}{/if}
		</div>
	{/each}
</div>

<style>
	.cc-zone {
		display: flex;
		align-items: center;
		min-width: 8px;
		min-height: 100%;
		gap: 2px;
		border-radius: var(--cc-radius-sm);
	}
	.cc-zone.vertical {
		flex-direction: column;
		align-items: stretch;
	}
	.cc-zone.drop-target {
		background: var(--cc-accent-muted);
	}
	.cc-zone-item {
		position: relative;
		display: flex;
		align-items: center;
		align-self: stretch;
		min-width: 0;
	}
	.cc-zone-item.insert-before::before,
	.cc-zone-item.insert-after::after {
		content: '';
		position: absolute;
		top: 2px;
		bottom: 2px;
		width: 2px;
		border-radius: 1px;
		background: var(--cc-accent);
		pointer-events: none;
	}
	.cc-zone-item.insert-before::before {
		left: -2px;
	}
	.cc-zone-item.insert-after::after {
		right: -2px;
	}
	.vertical > .cc-zone-item.insert-before::before,
	.vertical > .cc-zone-item.insert-after::after {
		top: auto;
		bottom: auto;
		left: 2px;
		right: 2px;
		width: auto;
		height: 2px;
	}
	.vertical > .cc-zone-item.insert-before::before {
		top: -2px;
	}
	.vertical > .cc-zone-item.insert-after::after {
		bottom: -2px;
	}
</style>

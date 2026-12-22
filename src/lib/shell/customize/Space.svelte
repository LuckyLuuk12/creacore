<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { SPACE_SIZES, type CustomizableItem } from '#lib/core/customization/customization-service.ts';

	/** An empty space among buttons. Drag it to move it, its end to size it; right-click for more. */
	let { item, orientation }: { item: CustomizableItem; orientation: 'horizontal' | 'vertical' } = $props();
	const app = getApp();
	const vertical = $derived(orientation === 'vertical');
	let sizing = $state<number>();
	const size = $derived(sizing ?? item.space!.size);
	const clamp = (n: number) => Math.min(SPACE_SIZES.max, Math.max(SPACE_SIZES.min, n));

	function resize(event: PointerEvent) {
		if (event.button !== 0) return;
		event.stopPropagation();
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const at = (e: PointerEvent) => (vertical ? e.clientY : e.clientX);
		const from = at(event);
		const start = item.space!.size;
		const move = (e: PointerEvent) => (sizing = clamp(start + at(e) - from));
		const up = () => {
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', up);
			handle.removeEventListener('pointercancel', up);
			if (sizing !== undefined) app.customization.changeSpace(item.id, { size: sizing });
			sizing = undefined;
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', up);
		handle.addEventListener('pointercancel', up);
	}
</script>

<div class="space" class:vertical class:sizing={sizing !== undefined} style:--size="{size}px" title="Space: drag to move, drag its end to size, right-click to remove">
	{#if item.space!.line}<span class="line"></span>{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<span class="handle" draggable="true" ondragstart={(e) => (e.preventDefault(), e.stopPropagation())} onpointerdown={resize}></span>
</div>

<style>
	.space {
		position: relative;
		display: grid;
		flex: none;
		place-items: center;
		width: var(--size);
		height: 24px;
		border-radius: var(--cc-radius-sm);
		cursor: grab;
	}
	.vertical {
		width: 36px;
		height: var(--size);
	}
	.space:hover,
	.sizing {
		background: repeating-linear-gradient(45deg, var(--cc-bg-hover) 0 4px, transparent 4px 8px);
	}
	.line {
		width: 1px;
		height: 18px;
		background: var(--cc-border-strong);
	}
	.vertical .line {
		width: 24px;
		height: 1px;
	}
	.handle {
		position: absolute;
		top: 0;
		right: -3px;
		bottom: 0;
		width: 7px;
		cursor: ew-resize;
		touch-action: none;
	}
	.vertical .handle {
		top: auto;
		right: 0;
		bottom: -3px;
		left: 0;
		width: auto;
		height: 7px;
		cursor: ns-resize;
	}
	.space:hover .handle::after,
	.sizing .handle::after {
		content: '';
		position: absolute;
		inset: 2px;
		border-radius: 2px;
		background: var(--cc-accent);
	}
</style>

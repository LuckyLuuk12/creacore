<script lang="ts">
	import type { Component } from 'svelte';
	import SquareDashed from '@lucide/svelte/icons/square-dashed';
	import Lasso from '@lucide/svelte/icons/lasso';
	import Wand from '@lucide/svelte/icons/wand';
	import SquareMousePointer from '@lucide/svelte/icons/square-dashed-mouse-pointer';
	import Crop from '@lucide/svelte/icons/crop';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Brush from '@lucide/svelte/icons/brush';
	import Droplet from '@lucide/svelte/icons/droplet';
	import SprayCan from '@lucide/svelte/icons/spray-can';
	import Highlighter from '@lucide/svelte/icons/highlighter';
	import Eraser from '@lucide/svelte/icons/eraser';
	import PaintBucket from '@lucide/svelte/icons/paint-bucket';
	import Pipette from '@lucide/svelte/icons/pipette';
	import Shapes from '@lucide/svelte/icons/shapes';
	import Type from '@lucide/svelte/icons/type';
	import Hand from '@lucide/svelte/icons/hand';
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import { paintState, type ToolId } from '../paint-state.svelte';
	import { cssColor } from './raster';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';

	let { tool, onselect }: { tool: ToolId; onselect: (tool: ToolId) => void } = $props();
	const paint = $derived(paintState.current!);

	const TOOLS: { id: ToolId; label: string; key: string; icon: Component }[] = [
		{ id: 'select', label: 'Select', key: 'S', icon: SquareDashed },
		{ id: 'lasso', label: 'Free-form Select', key: 'L', icon: Lasso },
		{ id: 'wand', label: 'Magic Wand (select a colour)', key: 'W', icon: Wand },
		{ id: 'magic', label: 'Magic Select (select an object)', key: 'Q', icon: SquareMousePointer },
		{ id: 'crop', label: 'Crop', key: 'C', icon: Crop },
		{ id: 'pencil', label: 'Pencil (hard pixels)', key: 'P', icon: Pencil },
		{ id: 'brush', label: 'Brush', key: 'B', icon: Brush },
		{ id: 'soft', label: 'Soft Brush', key: '', icon: Droplet },
		{ id: 'spray', label: 'Spray', key: 'A', icon: SprayCan },
		{ id: 'marker', label: 'Marker', key: 'M', icon: Highlighter },
		{ id: 'eraser', label: 'Eraser', key: 'E', icon: Eraser },
		{ id: 'fill', label: 'Fill', key: 'G', icon: PaintBucket },
		{ id: 'picker', label: 'Colour Picker', key: 'I', icon: Pipette },
		{ id: 'shape', label: 'Shapes', key: 'U', icon: Shapes },
		{ id: 'text', label: 'Text', key: 'T', icon: Type },
		{ id: 'pan', label: 'Pan (or hold Space)', key: 'H', icon: Hand }
	];

	let primaryInput = $state<HTMLInputElement>();
	let secondaryInput = $state<HTMLInputElement>();
	const opaque = (hex: string) => hex.slice(0, 7);
</script>

<HideableGroup group="graphics.tools" label="Tools">
<div class="strip" role="toolbar" aria-label="Tools" aria-orientation="vertical">
	{#each TOOLS as t (t.id)}
		{@const Icon = t.icon}
		<Hideable id="graphics.tool.{t.id}" label={t.label}>
			<button type="button" class="tool" class:active={tool === t.id} aria-pressed={tool === t.id} title={t.key ? `${t.label} (${t.key})` : t.label} onclick={() => onselect(t.id)}>
				<Icon size={17} aria-hidden="true" />
			</button>
		</Hideable>
	{/each}
	<Hideable id="graphics.tool.colors" label="Colours">
	<div class="colors" title="Primary colour (left click) and secondary colour (right click)">
		<button type="button" class="swatch secondary" style:--c={cssColor(paint.settings.secondary)} aria-label="Secondary colour" onclick={() => secondaryInput?.click()}></button>
		<button type="button" class="swatch primary" style:--c={cssColor(paint.settings.primary)} aria-label="Primary colour" onclick={() => primaryInput?.click()}></button>
		<input bind:this={primaryInput} type="color" list="cc-palette" value={opaque(paint.settings.primary)} oninput={(e) => paint.update({ primary: e.currentTarget.value })} />
		<input bind:this={secondaryInput} type="color" list="cc-palette" value={opaque(paint.settings.secondary)} oninput={(e) => paint.update({ secondary: e.currentTarget.value })} />
	</div>
	</Hideable>
	<Hideable id="graphics.tool.swapColors" label="Swap Colours">
		<button type="button" class="tool small" title="Swap Colours (X)" onclick={() => paint.swapColors()}>
			<ArrowLeftRight size={13} aria-hidden="true" />
		</button>
	</Hideable>
</div>
</HideableGroup>

<style>
	.strip {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		flex: none;
		width: 40px;
		padding: 6px 0;
		border-right: var(--cc-border-width) solid var(--cc-border);
		overflow-y: auto;
	}
	.tool {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		padding: 0;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.tool:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}
	.tool.active {
		background: color-mix(in srgb, var(--cc-accent) 22%, transparent);
		color: var(--cc-accent);
	}
	.tool.small {
		height: 22px;
	}
	.colors {
		position: relative;
		width: 30px;
		height: 30px;
		margin-top: 8px;
	}
	.swatch {
		position: absolute;
		width: 20px;
		height: 20px;
		padding: 0;
		border: 1px solid var(--cc-border-strong, var(--cc-border));
		border-radius: 3px;
		background:
			linear-gradient(var(--c), var(--c)),
			repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 8px 8px;
		box-shadow: 0 0 0 1px var(--cc-bg-editor);
	}
	.primary {
		left: 0;
		top: 0;
		z-index: 1;
	}
	.secondary {
		right: 0;
		bottom: 0;
	}
	input[type='color'] {
		position: absolute;
		width: 0;
		height: 0;
		opacity: 0;
		pointer-events: none;
	}
</style>

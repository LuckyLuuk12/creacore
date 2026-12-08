<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Heart from '@lucide/svelte/icons/heart';
	import Plus from '@lucide/svelte/icons/plus';
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import { getApp } from '#lib/app/app-context.ts';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { DEFAULT_COLORS, paintState } from '../paint-state.svelte';
	import { ImageModel } from '../image/image-model.svelte';
	import { cssColor, parseHex, toHex } from '../image/raster';

	/**
	 * Colours for the image editor: the current primary and secondary colour,
	 * then collapsible palettes (default colours, favourites, colours found in
	 * the active image, custom colours). Left click picks the primary colour,
	 * right click the secondary one.
	 */
	let {}: PanelProps = $props();
	const app = getApp();
	const paint = $derived(paintState.current);
	const s = $derived(paint?.settings);

	const model = $derived.by(() => {
		const m = app.editorArea.activeDocument?.model;
		return m instanceof ImageModel ? m : undefined;
	});

	// Colours of the active image, recounted a moment after it changes.
	let found = $state<{ hex: string; count: number }[]>([]);
	let distinct = $state(0);
	$effect(() => {
		const m = model;
		void m?.revision;
		if (!m || !m.loaded || s?.collapsed.includes('image')) {
			found = [];
			return;
		}
		const timer = setTimeout(() => {
			const result = m.colors();
			found = result.colors;
			distinct = result.distinct;
		}, 250);
		return () => clearTimeout(timer);
	});

	let hexInput = $state('');
	$effect(() => {
		hexInput = s?.primary ?? '';
	});

	function pick(hex: string, event: MouseEvent) {
		event.preventDefault();
		paint?.update(event.button === 2 ? { secondary: hex } : { primary: hex });
	}

	function setPrimaryHex(value: string) {
		const v = value.trim();
		if (/^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) paint?.update({ primary: toHex(parseHex(v)) });
	}

	const alpha = $derived(s ? parseHex(s.primary)[3] : 255);

	function setAlpha(value: number) {
		if (!s) return;
		const [r, g, b] = parseHex(s.primary);
		paint?.update({ primary: toHex([r, g, b, value]) });
	}

	const sections = $derived([
		{ id: 'default', title: 'Default colours', colors: DEFAULT_COLORS, removable: undefined },
		{ id: 'favorites', title: 'Favourites', colors: s?.favorites ?? [], removable: 'favorites' as const },
		{ id: 'image', title: model ? `In this image${distinct ? ` (${distinct > found.length ? `top ${found.length} of ${distinct}` : distinct})` : ''}` : 'In this image', colors: found.map((f) => f.hex), removable: undefined },
		{ id: 'custom', title: 'Custom colours', colors: s?.custom ?? [], removable: 'custom' as const }
	]);
</script>

{#if paint && s}
	<div class="panel">
		<div class="current">
			<div class="pair">
				<label class="big" title="Primary colour (left click)" style:--c={cssColor(s.primary)}>
					<input type="color" value={s.primary.slice(0, 7)} oninput={(e) => paint.update({ primary: toHex([...parseHex(e.currentTarget.value).slice(0, 3), alpha] as [number, number, number, number]) })} />
				</label>
				<button type="button" class="swap" title="Swap (X)" onclick={() => paint.swapColors()}><ArrowLeftRight size={12} /></button>
				<label class="big secondary" title="Secondary colour (right click)" style:--c={cssColor(s.secondary)}>
					<input type="color" value={s.secondary.slice(0, 7)} oninput={(e) => paint.update({ secondary: e.currentTarget.value })} />
				</label>
			</div>
			<div class="fields">
				<input class="hex" aria-label="Primary colour (hex)" bind:value={hexInput} onchange={() => setPrimaryHex(hexInput)} spellcheck="false" />
				<label class="alpha" title="Opacity of the primary colour">
					α <input type="range" min="0" max="255" value={alpha} oninput={(e) => setAlpha(+e.currentTarget.value)} />
				</label>
				<div class="row-actions">
					<button type="button" title="Add the primary colour to favourites" onclick={() => paint.addTo('favorites', s.primary)}><Heart size={13} /> Favourite</button>
					<button type="button" title="Add the primary colour to custom colours" onclick={() => paint.addTo('custom', s.primary)}><Plus size={13} /> Custom</button>
				</div>
			</div>
		</div>

		{#each sections as section (section.id)}
			{@const collapsed = s.collapsed.includes(section.id)}
			<section>
				<button type="button" class="header" aria-expanded={!collapsed} onclick={() => paint.toggleSection(section.id)}>
					<span class="chevron" class:open={!collapsed}><ChevronRight size={13} /></span>
					{section.title}
				</button>
				{#if !collapsed}
					{#if section.colors.length}
						<div class="swatches">
							{#each section.colors as color, i (`${color}-${i}`)}
								<button
									type="button"
									class="swatch"
									class:selected={color === s.primary}
									style:--c={cssColor(color)}
									title={`${color}${section.removable ? ' (middle click to remove)' : ''}`}
									aria-label={color}
									onmousedown={(e) => {
										if (e.button === 1 && section.removable) {
											e.preventDefault();
											paint.removeFrom(section.removable, color);
										}
									}}
									onclick={(e) => pick(color, e)}
									oncontextmenu={(e) => pick(color, e)}
								></button>
							{/each}
						</div>
					{:else}
						<p class="empty">
							{section.id === 'image' ? (model ? 'No colours yet.' : 'Open an image.') : section.id === 'favorites' ? 'Use Favourite to keep the primary colour here.' : 'Use Custom to add the primary colour.'}
						</p>
					{/if}
				{/if}
			</section>
		{/each}
	</div>
{/if}

<style>
	.panel {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 8px 10px;
		font-size: var(--cc-font-size-sm);
		overflow-y: auto;
		height: 100%;
		box-sizing: border-box;
	}
	.current {
		display: flex;
		gap: 10px;
		padding-bottom: 8px;
		border-bottom: 1px solid var(--cc-border);
	}
	.pair {
		position: relative;
		width: 56px;
		height: 56px;
		flex: none;
	}
	.big {
		position: absolute;
		left: 0;
		top: 0;
		width: 36px;
		height: 36px;
		border: 1px solid var(--cc-border);
		border-radius: 4px;
		background:
			linear-gradient(var(--c), var(--c)),
			repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 10px 10px;
		z-index: 1;
		cursor: pointer;
	}
	.big.secondary {
		left: auto;
		top: auto;
		right: 0;
		bottom: 0;
		z-index: 0;
	}
	.big input {
		opacity: 0;
		width: 100%;
		height: 100%;
		cursor: pointer;
	}
	.swap {
		position: absolute;
		right: 0;
		top: 0;
		display: grid;
		place-items: center;
		width: 16px;
		height: 16px;
		padding: 0;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
	}
	.fields {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		flex: 1;
	}
	.hex {
		height: 22px;
		padding: 0 6px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, transparent);
		color: var(--cc-fg);
		font-family: var(--cc-font-mono, monospace);
		font-size: var(--cc-font-size-xs);
	}
	.alpha {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--cc-fg-muted);
	}
	.alpha input {
		flex: 1;
		min-width: 0;
		accent-color: var(--cc-accent);
	}
	.row-actions {
		display: flex;
		gap: 4px;
	}
	.row-actions button {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 2px 6px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
	.row-actions button:hover {
		color: var(--cc-fg);
		background: var(--cc-bg-hover);
	}
	.header {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		padding: 4px 0;
		border: none;
		background: none;
		color: var(--cc-fg);
		font: inherit;
		font-weight: 600;
		text-align: left;
	}
	.chevron {
		display: inline-flex;
		transition: transform 0.12s;
	}
	.chevron.open {
		transform: rotate(90deg);
	}
	.swatches {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(20px, 1fr));
		gap: 3px;
		padding: 2px 0 6px;
	}
	.swatch {
		aspect-ratio: 1;
		padding: 0;
		border: 1px solid var(--cc-border);
		border-radius: 3px;
		background:
			linear-gradient(var(--c), var(--c)),
			repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 8px 8px;
	}
	.swatch:hover {
		outline: 1px solid var(--cc-fg-muted);
	}
	.swatch.selected {
		outline: 2px solid var(--cc-accent);
		outline-offset: 1px;
	}
	.empty {
		margin: 0 0 6px 17px;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
</style>

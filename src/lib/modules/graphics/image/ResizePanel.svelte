<script lang="ts">
	import { untrack } from 'svelte';
	import { paintState } from '../paint-state.svelte';
	import type { ImageModel } from './image-model.svelte';
	import { keepAspect } from './raster';

	/**
	 * Size controls for the Properties panel: the current width and height,
	 * editable in pixels or percent, with the aspect ratio locked or free and
	 * the image resized with the canvas (stretching its pixels) or only the
	 * canvas (keeping the pixels at an anchor). Both choices are shared with
	 * the resize handles on the image's edges.
	 */
	let { model }: { model: ImageModel } = $props();

	const ANCHORS = ['top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'];

	let percent = $state(false);
	const paint = $derived(paintState.current);
	const lock = $derived(paint?.settings.resizeLock ?? true);
	const withImage = $derived(paint?.settings.resizeWithImage ?? true);
	let smooth = $state(false);
	let anchor = $state('center');
	let width = $state(0);
	let height = $state(0);

	// The fields follow the image's size (another image, a crop, undo).
	$effect(() => {
		const w = model.width;
		const h = model.height;
		untrack(() => {
			width = w;
			height = h;
			// Small images are usually pixel art: keep their pixels sharp.
			smooth = Math.max(w, h) > 256;
		});
	});

	const changed = $derived(width !== model.width || height !== model.height);
	const shown = (px: number, of: number) => (percent ? Math.round((px / of) * 1000) / 10 : px);
	const fromShown = (v: number, of: number) => (percent ? Math.round((v / 100) * of) : Math.round(v));

	function change(side: 'width' | 'height', value: number) {
		if (!Number.isFinite(value) || value <= 0) return;
		const px = Math.max(1, fromShown(value, side === 'width' ? model.width : model.height));
		if (lock) ({ width, height } = keepAspect(model.width, model.height, side, px));
		else if (side === 'width') width = px;
		else height = px;
	}

	function apply() {
		if (changed) model.resize(width, height, { scale: withImage, smooth, anchor });
	}

	function reset() {
		width = model.width;
		height = model.height;
	}
</script>

<form
	class="resize"
	onsubmit={(e) => {
		e.preventDefault();
		apply();
	}}
>
	<div class="units" role="radiogroup" aria-label="Units">
		<button type="button" class:on={!percent} onclick={() => (percent = false)}>Pixels</button>
		<button type="button" class:on={percent} onclick={() => (percent = true)}>Percent</button>
	</div>
	<div class="size">
		<label>Width <input type="number" min="1" step="any" value={shown(width, model.width)} disabled={!model.editable} onchange={(e) => change('width', +e.currentTarget.value)} /></label>
		<label>Height <input type="number" min="1" step="any" value={shown(height, model.height)} disabled={!model.editable} onchange={(e) => change('height', +e.currentTarget.value)} /></label>
	</div>
	<label class="check"><input type="checkbox" checked={lock} onchange={(e) => paint?.update({ resizeLock: e.currentTarget.checked })} /> Lock aspect ratio</label>
	<label class="check"><input type="checkbox" checked={withImage} onchange={(e) => paint?.update({ resizeWithImage: e.currentTarget.checked })} /> Resize image with canvas</label>
	{#if withImage}
		<label class="check"><input type="checkbox" bind:checked={smooth} /> Smooth (off keeps pixels sharp)</label>
	{:else}
		<div class="anchor-row">
			<span>Anchor</span>
			<div class="anchors" role="radiogroup" aria-label="Anchor">
				{#each ANCHORS as a (a)}
					<button type="button" class:on={anchor === a} aria-label={a} title={a.replace('-', ' ')} onclick={() => (anchor = a)}></button>
				{/each}
			</div>
		</div>
	{/if}
	{#if changed}
		<p class="hint">{model.width} × {model.height} → {width} × {height} px</p>
		<div class="buttons">
			<button type="button" onclick={reset}>Reset</button>
			<button type="submit" class="primary">Apply</button>
		</div>
	{/if}
</form>

<style>
	.resize {
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-size: var(--cc-font-size-sm);
	}
	.units {
		display: flex;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		overflow: hidden;
	}
	.units button {
		flex: 1;
		padding: 3px;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
	}
	.units .on {
		background: color-mix(in srgb, var(--cc-accent) 22%, transparent);
		color: var(--cc-fg);
	}
	.size {
		display: flex;
		align-items: flex-end;
		gap: 6px;
	}
	.size label {
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: 1;
		color: var(--cc-fg-muted);
	}
	.size input {
		width: 100%;
		height: 24px;
		box-sizing: border-box;
		padding: 0 6px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, transparent);
		color: var(--cc-fg);
		font: inherit;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.anchor-row {
		display: flex;
		align-items: center;
		gap: 12px;
		color: var(--cc-fg-muted);
	}
	.anchors {
		display: grid;
		grid-template-columns: repeat(3, 18px);
		gap: 3px;
	}
	.anchors button {
		width: 18px;
		height: 18px;
		padding: 0;
		border: 1px solid var(--cc-border);
		border-radius: 3px;
		background: transparent;
	}
	.anchors .on {
		background: var(--cc-accent);
		border-color: var(--cc-accent);
	}
	.hint {
		margin: 0;
		color: var(--cc-fg-subtle);
		font-variant-numeric: tabular-nums;
	}
	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 6px;
	}
	.buttons button {
		padding: 4px 12px;
		border: 1px solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
	}
	.buttons .primary {
		border-color: var(--cc-accent);
		background: var(--cc-accent);
		color: var(--cc-fg-on-accent, #fff);
	}
</style>

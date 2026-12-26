<script lang="ts">
	import { onMount } from 'svelte';
	import { LOOKS, NO_TONE, type Look } from '#lib/core/color/tone.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import { NO_ADJUSTMENTS, type Adjustments } from './adjust';
	import type { ImageModel } from './image-model.svelte';

	/** Looks and sliders with a live preview on the layer (or the selection); one undo step when applied. */
	let { model, onclose }: { model: ImageModel; onclose: () => void } = $props();

	let values = $state<Adjustments>({ ...NO_ADJUSTMENTS });
	let original = $state(false);
	let panel = $state<HTMLElement>();
	const PLAIN = { brightness: 1, contrast: 1, saturation: 1, vignette: 0, ...NO_TONE };

	type Slider = [key: keyof Adjustments, label: string, min: number, max: number, scale: number, unit: string];
	const SLIDERS: { title: string; sliders: Slider[] }[] = [
		{ title: 'Light', sliders: [['brightness', 'Brightness', 0, 300, 100, '%'], ['contrast', 'Contrast', 0, 300, 100, '%'], ['fade', 'Faded', 0, 100, 100, '%'], ['vignette', 'Vignette', 0, 100, 100, '%']] },
		{ title: 'Colour', sliders: [['saturation', 'Saturation', 0, 300, 100, '%'], ['temperature', 'Warmth', -100, 100, 100, ''], ['tint', 'Tint', -100, 100, 100, ''], ['hue', 'Hue', -180, 180, 1, '°'], ['sepia', 'Sepia', 0, 100, 100, '%'], ['invert', 'Negative', 0, 100, 100, '%']] },
		{ title: 'Detail', sliders: [['sharpen', 'Sharpen', 0, 200, 100, '%'], ['blur', 'Blur', 0, 60, 1, ' px'], ['glow', 'Glow', 0, 100, 100, '%'], ['grain', 'Grain', 0, 100, 100, '%'], ['pixelate', 'Pixelate', 1, 64, 1, ' px'], ['posterize', 'Colour steps', 0, 16, 1, '']] }
	];
	const isLook = (look: Look) => (Object.keys(PLAIN) as (keyof typeof PLAIN)[]).every((k) => values[k] === (look.values[k] ?? PLAIN[k]));
	const changed = $derived((Object.keys(values) as (keyof Adjustments)[]).some((k) => values[k] !== NO_ADJUSTMENTS[k]));

	// At most one preview per frame, however fast a slider moves.
	let frame = 0;
	$effect(() => {
		const next = original ? { ...NO_ADJUSTMENTS } : { ...values };
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => model.previewAdjust(next));
	});

	onMount(() => {
		panel?.focus();
		return () => cancelAnimationFrame(frame);
	});

	function finish(keep: boolean) {
		cancelAnimationFrame(frame);
		if (keep) model.previewAdjust({ ...values });
		model.finishAdjust(keep && changed);
		onclose();
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') finish(false);
		else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) finish(true);
		else return;
		event.preventDefault();
		event.stopPropagation();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div class="adjust" role="dialog" aria-label="Adjust" tabindex="-1" bind:this={panel} {onkeydown}>
	<div class="scroll">
		<h3>Looks</h3>
		<div class="chips">
			{#each LOOKS as look (look.id)}
				<button type="button" aria-pressed={isLook(look)} onclick={() => Object.assign(values, PLAIN, isLook(look) ? {} : look.values)}>{look.label}</button>
			{/each}
		</div>
		{#each SLIDERS as group (group.title)}
			<h3>{group.title}</h3>
			{#each group.sliders as [key, label, min, max, scale, unit] (key)}
				<label title="Double-click for no change">
					<span>{label}</span>
					<input type="range" {min} {max} value={Math.round(values[key] * scale)} oninput={(e) => (values[key] = +e.currentTarget.value / scale)} ondblclick={() => (values[key] = NO_ADJUSTMENTS[key])} />
					<output>{Math.round(values[key] * scale)}{unit}</output>
				</label>
			{/each}
		{/each}
	</div>
	<footer>
		<Button size="sm" title="Hold to see the picture as it was" onpointerdown={() => (original = true)} onpointerup={() => (original = false)} onpointerleave={() => (original = false)}>Compare</Button>
		<Button size="sm" disabled={!changed} onclick={() => (values = { ...NO_ADJUSTMENTS })}>Reset</Button>
		<span></span>
		<Button size="sm" onclick={() => finish(false)}>Cancel</Button>
		<Button size="sm" variant="primary" onclick={() => finish(true)}>Apply</Button>
	</footer>
</div>

<style>
	.adjust {
		display: flex;
		flex: 0 0 280px;
		flex-direction: column;
		box-sizing: border-box;
		min-height: 0;
		border-left: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel);
		color: var(--cc-fg);
		font-size: var(--cc-font-size-xs);
		outline: none;
	}
	/* Without room for both, it lies over the lower part of the picture. */
	@container (max-width: 520px) {
		.adjust {
			position: absolute;
			inset: auto 0 0;
			z-index: 15;
			max-height: 50%;
			border-top: var(--cc-border-width) solid var(--cc-border);
		}
	}
	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 var(--cc-space-3) var(--cc-space-2);
	}
	h3 {
		margin: var(--cc-space-3) 0 6px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: 600;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.chips button {
		padding: 3px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: 99px;
		background: var(--cc-bg-input);
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.chips button:hover {
		background: var(--cc-bg-hover);
	}
	.chips button[aria-pressed='true'] {
		border-color: var(--cc-accent);
		color: var(--cc-accent);
	}
	label {
		display: grid;
		grid-template-columns: 76px 1fr 46px;
		align-items: center;
		gap: 8px;
		min-height: 22px;
	}
	input {
		width: 100%;
		min-width: 0;
	}
	output {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	footer {
		display: flex;
		gap: 6px;
		padding: var(--cc-space-2) var(--cc-space-3);
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
	footer span {
		flex: 1;
	}
</style>

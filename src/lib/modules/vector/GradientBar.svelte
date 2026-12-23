<script lang="ts">
	import Button from '#lib/components/ui/Button.svelte';
	import { between, css, type Stop } from './gradients';

	/** The colours of a gradient: click the bar for another one, drag them along it. */
	interface Props {
		stops: readonly Stop[];
		disabled?: boolean;
		onchange: (stops: Stop[]) => void;
	}
	let { stops, disabled = false, onchange }: Props = $props();

	let bar = $state<HTMLDivElement>();
	let chosen = $state(0);
	/** While one is being dragged. */
	let moving = $state.raw<Stop[]>();
	const shown = $derived(moving ?? stops);
	const index = $derived(Math.min(chosen, shown.length - 1));
	const stop = $derived(shown[index]);

	const place = (e: PointerEvent) => {
		const box = bar!.getBoundingClientRect();
		return Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * 100) / 100;
	};
	const sorted = (list: readonly Stop[], keep: Stop) => {
		const next = [...list].sort((a, b) => a.at - b.at);
		chosen = next.indexOf(keep);
		return next;
	};
	const change = (part: Partial<Stop>) => {
		if (!stop) return;
		const next = { ...stop, ...part };
		onchange(sorted(stops.map((s, i) => (i === index ? next : s)), next));
	};
	function add(e: PointerEvent) {
		if (disabled || e.button !== 0 || e.target !== bar) return;
		const at = place(e);
		const next = { at, ...between(stops, at) };
		onchange(sorted([...stops, next], next));
	}
	function drag(e: PointerEvent, i: number) {
		if (disabled || e.button !== 0) return;
		e.stopPropagation();
		chosen = i;
		const handle = e.currentTarget as HTMLElement;
		handle.setPointerCapture(e.pointerId);
		const from = stops[i]!;
		const move = (m: PointerEvent) => {
			const at = place(m);
			if (!moving && at === from.at) return;
			moving = stops.map((s, n) => (n === i ? { ...from, at } : s));
		};
		const end = (done: boolean) => () => {
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', up);
			handle.removeEventListener('pointercancel', off);
			const list = moving;
			moving = undefined;
			if (done && list) onchange(sorted(list, list[i]!));
		};
		const [up, off] = [end(true), end(false)];
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', up);
		handle.addEventListener('pointercancel', off);
	}
	function remove() {
		if (stops.length <= 2) return;
		onchange(stops.filter((_, i) => i !== index));
		chosen = Math.max(0, index - 1);
	}
	function key(e: KeyboardEvent, i: number) {
		const by = e.key === 'ArrowLeft' ? -0.01 : e.key === 'ArrowRight' ? 0.01 : 0;
		if (!by && e.key !== 'Delete') return;
		e.preventDefault();
		e.stopPropagation();
		chosen = i;
		if (e.key === 'Delete') remove();
		else change({ at: Math.min(1, Math.max(0, stops[i]!.at + by)) });
	}
</script>

<div class="gradient">
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="bar" bind:this={bar} style:--g={css([...shown].sort((a, b) => a.at - b.at))} title="Click to add a colour" onpointerdown={add}>
		{#each shown as s, i (i)}
			<button type="button" class:chosen={i === index} style:left="{s.at * 100}%" style:background={s.color} {disabled} aria-label={`Colour at ${Math.round(s.at * 100)}%`} onpointerdown={(e) => drag(e, i)} onfocus={() => (chosen = i)} onkeydown={(e) => key(e, i)}></button>
		{/each}
	</div>
	{#if stop}
		<div class="stop">
			<label class="swatch" style:background={stop.color}><input type="color" value={stop.color} {disabled} aria-label="Colour" onchange={(e) => change({ color: e.currentTarget.value })} /></label>
			<label class="opacity" title="Opacity"><input type="number" min="0" max="100" step="5" value={Math.round(stop.opacity * 100)} {disabled} aria-label="Opacity" onchange={(e) => e.currentTarget.value !== '' && change({ opacity: Math.min(1, Math.max(0, e.currentTarget.valueAsNumber / 100)) })} />%</label>
			<Button size="sm" variant="ghost" disabled={disabled || stops.length <= 2} onclick={remove}>Remove</Button>
			<Button size="sm" variant="ghost" {disabled} onclick={() => onchange([...stops].reverse().map((s) => ({ ...s, at: 1 - s.at })))}>Turn Around</Button>
		</div>
	{/if}
</div>

<style>
	.gradient {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.bar {
		position: relative;
		height: 18px;
		margin: 0 6px;
		border: 1px solid var(--cc-border-strong);
		border-radius: 3px;
		background:
			var(--g),
			repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 8px 8px;
		cursor: copy;
		touch-action: none;
	}
	.bar button {
		position: absolute;
		top: -3px;
		width: 11px;
		height: 22px;
		padding: 0;
		border: 2px solid #fff;
		border-radius: 3px;
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
		cursor: ew-resize;
		transform: translateX(-50%);
		touch-action: none;
	}
	.bar button.chosen {
		z-index: 1;
		box-shadow: 0 0 0 2px var(--cc-accent);
	}
	.stop {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
	}
	.swatch {
		position: relative;
		width: 26px;
		height: 20px;
		border: 1px solid var(--cc-border-strong);
		border-radius: 3px;
	}
	.swatch input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	.opacity {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		color: var(--cc-fg-subtle);
	}
	.opacity input {
		width: 44px;
		height: 22px;
		padding: 0 4px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input, var(--cc-bg-editor));
		color: var(--cc-fg);
		font: inherit;
	}
</style>

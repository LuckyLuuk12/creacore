<script lang="ts">
	import FileAudio from '@lucide/svelte/icons/file-headphone';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import X from '@lucide/svelte/icons/x';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import { onMeter } from './mixer';
	import type { Recorder } from './recorder.svelte';
	import { GAIN } from './scenes';

	/** How loud every sound is, with its volume. */
	let { recorder, visible }: { recorder: Recorder; visible: boolean } = $props();
	const channels = $derived(recorder.setup.sources.filter((s) => s.kind === 'microphone' || recorder.sounding.has(s.id)));
	const MARKS = [0, -10, -20, -30, -40, -50, -60];

	interface Shown {
		left: number;
		right: number;
		/** The loudest of the last seconds. */
		peak: number;
		until: number;
		/** Since when there is no sound at all. */
		quiet: number;
	}
	let shown = $state.raw<Record<string, Shown>>({});
	$effect(() => {
		if (!visible) return;
		let next = 0;
		let last = performance.now();
		const read = (now: number) => {
			next = requestAnimationFrame(read);
			const fall = ((now - last) / 1000) * 24;
			last = now;
			const out: Record<string, Shown> = {};
			for (const { id } of channels) {
				if (!recorder.sounding.has(id)) continue;
				const { left, right } = recorder.level(id);
				const old = shown[id] ?? { left: -60, right: -60, peak: -Infinity, until: 0, quiet: now };
				const loud = Math.max(left, right);
				const hold = loud >= old.peak || now > old.until;
				out[id] = {
					// It rises at once and falls slowly, so that it can be read.
					left: Math.max(left, old.left - fall, -60),
					right: Math.max(right, old.right - fall, -60),
					peak: hold ? loud : old.peak,
					until: hold ? now + 1500 : old.until,
					quiet: loud > -Infinity ? now : old.quiet
				};
			}
			shown = out;
		};
		next = requestAnimationFrame(read);
		return () => cancelAnimationFrame(next);
	});
</script>

<div class="mixer">
	{#each channels as c (c.id)}
		{@const on = recorder.sounding.has(c.id)}
		{@const level = shown[c.id]}
		<div class="channel" class:off={!on}>
			<div class="name" title={c.name}>{c.name}</div>
			<div class="db">{level && level.peak > -60 ? level.peak.toFixed(1) : '-∞'} dB</div>
			<div class="body">
				<div class="marks" aria-hidden="true">{#each MARKS as m (m)}<span style:bottom="{onMeter(m) * 100}%">{-m}</span>{/each}</div>
				<div class="meter" role="meter" aria-label="Loudness of {c.name}" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(Math.max(level?.left ?? -60, level?.right ?? -60))}>
					{#each [level?.left ?? -60, level?.right ?? -60] as db, i (i)}
						<span class="bar"><i style:clip-path="inset({(1 - onMeter(db)) * 100}% 0 0 0)"></i>{#if level && level.peak > -60}<b class:hot={level.peak > -1} style:bottom="{onMeter(level.peak) * 100}%"></b>{/if}</span>
					{/each}
				</div>
				<input
					type="range"
					class="fader"
					min={GAIN.min}
					max={GAIN.max}
					step="0.5"
					value={c.gain}
					aria-label="Volume of {c.name}"
					title="{c.gain <= GAIN.min ? 'Silent' : `${c.gain > 0 ? '+' : ''}${c.gain} dB`}. Double-click: 0 dB."
					oninput={(e) => recorder.change(c.id, { gain: Number(e.currentTarget.value) })}
					ondblclick={() => recorder.change(c.id, { gain: 0 })}
				/>
			</div>
			<div class="buttons">
				<IconButton icon={c.muted ? VolumeX : Volume2} label={c.muted ? 'Sound On' : 'Mute'} size={15} active={c.muted} onclick={() => recorder.change(c.id, { muted: !c.muted })} />
				<IconButton icon={FileAudio} label="Record as a File of Its Own" size={15} active={c.apart} disabled={recorder.busy} onclick={() => recorder.change(c.id, { apart: !c.apart })} />
				{#if c.kind === 'microphone'}<IconButton icon={X} label="Remove" size={15} onclick={() => recorder.remove(c.id)} />{/if}
			</div>
			{#if !on}
				<button type="button" class="connect" disabled={!!recorder.connecting} onclick={() => void recorder.connect(c)}>Turn On</button>
			{:else if level && !c.muted && performance.now() - level.quiet > 4000}
				<div class="quiet" role="status">No sound</div>
			{/if}
		</div>
	{:else}
		<p>No sounds yet. Add a microphone, or a screen with its sound.</p>
	{/each}
</div>

<style>
	.mixer {
		display: flex;
		gap: var(--cc-space-3);
		height: 100%;
		min-height: 150px;
		overflow-x: auto;
	}
	.channel {
		display: flex;
		flex: none;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		width: 92px;
		min-height: 0;
	}
	.off .body {
		opacity: 0.4;
	}
	.name {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.db,
	.quiet {
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
		font-variant-numeric: tabular-nums;
	}
	.quiet {
		color: var(--cc-warning, #e5a13d);
	}
	.body {
		display: flex;
		flex: 1;
		gap: 5px;
		min-height: 60px;
		padding: 5px 0;
	}
	.marks {
		position: relative;
		width: 16px;
		color: var(--cc-fg-subtle);
		font-size: 9px;
		line-height: 1;
		text-align: right;
	}
	.marks span {
		position: absolute;
		right: 0;
		transform: translateY(50%);
	}
	.meter {
		display: flex;
		gap: 2px;
	}
	.bar {
		position: relative;
		width: 7px;
		background: color-mix(in srgb, var(--cc-fg) 10%, transparent);
	}
	.bar i {
		position: absolute;
		inset: 0;
		background: linear-gradient(to top, #3fae5a 0 66.6%, #e0b73a 66.6% 85%, #e0483e 85%);
	}
	.bar b {
		position: absolute;
		right: 0;
		left: 0;
		height: 2px;
		background: var(--cc-fg);
	}
	.bar b.hot {
		background: #ff5a4f;
	}
	.fader {
		width: 18px;
		margin: 0;
		accent-color: var(--cc-accent);
		direction: rtl;
		writing-mode: vertical-lr;
	}
	.buttons {
		display: flex;
	}
	.connect {
		padding: 1px var(--cc-space-2);
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	p {
		margin: 0;
		color: var(--cc-fg-subtle);
	}
</style>

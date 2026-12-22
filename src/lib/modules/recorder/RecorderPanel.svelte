<script lang="ts">
	import Camera from '@lucide/svelte/icons/camera';
	import Mic from '@lucide/svelte/icons/mic';
	import Monitor from '@lucide/svelte/icons/monitor';
	import { getApp } from '#lib/app/app-context.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { recorderState, type Picture } from './recorder.svelte';
	import { canRecord, canRecordScreen } from './recording';

	let {}: PanelProps = $props();
	const app = getApp();
	const recorder = $derived(recorderState.recorder);
	const screen = canRecordScreen();
	const choices: { id: Picture; label: string; icon: typeof Mic; shown: boolean }[] = [
		{ id: 'screen', label: 'Screen', icon: Monitor, shown: screen },
		{ id: 'camera', label: 'Camera', icon: Camera, shown: true },
		{ id: 'none', label: 'Sound', icon: Mic, shown: true }
	];
	$effect(() => {
		if (recorder && !screen && recorder.picture === 'screen') recorder.picture = 'camera';
	});
	const live = $derived(recorder?.state === 'recording' || recorder?.state === 'paused');
	const time = $derived.by(() => {
		const s = Math.floor(recorder?.seconds ?? 0);
		const two = (n: number) => String(n).padStart(2, '0');
		return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
	});

	const show = (video: HTMLVideoElement, stream: MediaStream) => {
		video.srcObject = stream;
		return { update: (next: MediaStream) => void (video.srcObject = next) };
	};
</script>

{#if !recorder || !canRecord()}
	<EmptyState title="Recording is not available">This system's web view cannot record. In the web version, a recent Chrome or Edge can.</EmptyState>
{:else}
	<div class="recorder">
		{#if live || recorder.state === 'saving'}
			{#if recorder.preview}
				<!-- svelte-ignore a11y_media_has_caption -->
				<video autoplay muted playsinline use:show={recorder.preview}></video>
			{/if}
			<div class="time" class:paused={recorder.state === 'paused'} role="timer"><span class="dot"></span>{time}</div>
			<div class="row">
				<Button variant="primary" disabled={!live} onclick={() => void recorder.stop()}>{live ? 'Stop' : 'Saving…'}</Button>
				<Button disabled={!live} onclick={() => recorder.togglePause()}>{recorder.state === 'paused' ? 'Go On' : 'Pause'}</Button>
			</div>
		{:else}
			<div class="choices" role="radiogroup" aria-label="What to record">
				{#each choices.filter((c) => c.shown) as c (c.id)}
					<button type="button" role="radio" aria-checked={recorder.picture === c.id} onclick={() => (recorder.picture = c.id)}><c.icon size={18} />{c.label}</button>
				{/each}
			</div>
			{#if recorder.picture !== 'none'}
				<label><input type="checkbox" bind:checked={recorder.microphone} /> Microphone</label>
			{/if}
			{#if recorder.picture === 'screen'}
				<label><input type="checkbox" bind:checked={recorder.computerSound} /> Sound of the computer, where the system allows it</label>
				<label><input type="checkbox" bind:checked={recorder.cameraToo} /> Camera too, as a video of its own</label>
			{/if}
			<Button variant="primary" disabled={recorder.busy} onclick={() => void recorder.start()}>Record</Button>
			<p>{app.project.root ? 'Saved in the open folder.' : 'You choose where to save it.'} Nothing is uploaded.</p>
			{#if screen}
				<hr />
				<div class="row">
					<Button disabled={recorder.busy} onclick={() => void recorder.screenshot()}>Screenshot</Button>
					<Button disabled={recorder.busy} onclick={() => void recorder.screenshot(5)}>In 5 Seconds</Button>
				</div>
			{/if}
		{/if}
	</div>
{/if}

<style>
	.recorder {
		display: flex;
		flex-direction: column;
		gap: var(--cc-space-3);
		height: 100%;
		box-sizing: border-box;
		padding: var(--cc-space-3);
		overflow: auto;
		font-size: var(--cc-font-size-sm);
	}
	.choices,
	.row {
		display: flex;
		gap: var(--cc-space-2);
	}
	.choices button {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		gap: var(--cc-space-1);
		padding: var(--cc-space-3) var(--cc-space-1);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-md);
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		cursor: pointer;
	}
	.choices button:hover {
		background: var(--cc-bg-hover);
	}
	.choices button[aria-checked='true'] {
		border-color: var(--cc-accent);
		color: var(--cc-fg);
	}
	label {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
	}
	input {
		accent-color: var(--cc-accent);
	}
	video {
		width: 100%;
		max-height: 50%;
		border-radius: var(--cc-radius-sm);
		background: #000;
	}
	.time {
		display: flex;
		align-items: center;
		gap: var(--cc-space-2);
		font-size: 22px;
		font-variant-numeric: tabular-nums;
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: #e5484d;
	}
	.paused .dot {
		background: var(--cc-fg-subtle);
	}
	p {
		margin: 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
	hr {
		width: 100%;
		margin: 0;
		border: none;
		border-top: var(--cc-border-width) solid var(--cc-border);
	}
</style>

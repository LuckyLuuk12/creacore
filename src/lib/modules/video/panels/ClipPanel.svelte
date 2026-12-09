<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import type { PanelProps } from '#lib/workspace/registry/panel-registry.ts';
	import { speedSelection, unlinkSelection, volumeSelection } from '../actions';
	import { assetOf, clipLength, formatTime, setEnvelope, SPEEDS, trackOf, withLinked } from '../timeline';
	import { VideoModel } from '../video-model.svelte';

	/**
	 * Settings of the selected clip (speed, volume, volume points), or of the
	 * whole edit when nothing is selected (frame size and rate).
	 */
	let {}: PanelProps = $props();
	const app = getApp();

	const model = $derived.by(() => {
		const m = app.editorArea.activeDocument?.model;
		return m instanceof VideoModel ? m : undefined;
	});

	const clips = $derived(model ? model.project.clips.filter((c) => withLinked(model.project, model.selection).has(c.id)) : []);
	const clip = $derived(clips[0]);
	const sounds = $derived(model ? clips.filter((c) => trackOf(model.project, c)?.kind === 'audio') : []);
	const fps = $derived(model?.project.fps ?? 30);

	const PRESETS = [
		{ label: '4K (3840×2160)', w: 3840, h: 2160 },
		{ label: '1080p (1920×1080)', w: 1920, h: 1080 },
		{ label: '720p (1280×720)', w: 1280, h: 720 },
		{ label: 'Vertical (1080×1920)', w: 1080, h: 1920 },
		{ label: 'Square (1080×1080)', w: 1080, h: 1080 }
	];

	function setProject(changes: { width?: number; height?: number; fps?: number }) {
		if (!model) return;
		const width = Math.round(Math.min(7680, Math.max(16, changes.width ?? model.project.width)) / 2) * 2;
		const height = Math.round(Math.min(4320, Math.max(16, changes.height ?? model.project.height)) / 2) * 2;
		const rate = Math.min(120, Math.max(1, changes.fps ?? model.project.fps));
		model.apply({ ...model.project, width, height, fps: rate }, 'Change Frame Settings');
	}

	function clearPoints() {
		if (!model) return;
		let project = model.project;
		for (const c of sounds) project = setEnvelope(project, c.id, []);
		model.apply(project, 'Clear Volume Points');
	}
</script>

{#if !model}
	<EmptyState title="No video open">Select a clip in a video edit to change its speed and volume.</EmptyState>
{:else if clip}
	{@const asset = assetOf(model.project, clip)}
	<div class="panel">
		<p class="title">{asset?.name ?? 'Missing file'}{clips.length > 1 ? ` and ${clips.length - 1} more` : ''}</p>
		<dl>
			<dt>Starts at</dt>
			<dd>{formatTime(clip.start, fps)}</dd>
			<dt>Length</dt>
			<dd>{formatTime(clipLength(clip), fps)}</dd>
			{#if asset?.kind !== 'image'}
				<dt>From source</dt>
				<dd>{formatTime(clip.in, fps)} to {formatTime(clip.out, fps)}</dd>
			{/if}
			<dt>Track</dt>
			<dd>{trackOf(model.project, clip)?.name}</dd>
		</dl>

		{#if asset?.kind !== 'image'}
			<h3>Speed</h3>
			<div class="row">
				<input
					type="range"
					min="0.1"
					max="4"
					step="0.05"
					value={clip.speed}
					onchange={(e) => speedSelection(model!, Number(e.currentTarget.value))}
				/>
				<input
					class="number"
					type="number"
					min="0.1"
					max="16"
					step="0.05"
					value={clip.speed}
					onchange={(e) => speedSelection(model!, Number(e.currentTarget.value) || 1)}
				/>
				<span>×</span>
			</div>
			<div class="chips">
				{#each SPEEDS as s (s)}
					<button type="button" class:active={clip.speed === s} onclick={() => speedSelection(model!, s)}>{s}×</button>
				{/each}
			</div>
			<p class="hint">Sound keeps its pitch when sped up or slowed down.</p>
		{/if}

		{#if sounds[0]}
			{@const sound = sounds[0]}
			<h3>Volume</h3>
			<div class="row">
				<input
					type="range"
					min="0"
					max="200"
					step="1"
					value={Math.round(sound.volume * 100)}
					onchange={(e) => volumeSelection(model!, Number(e.currentTarget.value) / 100)}
				/>
				<input
					class="number"
					type="number"
					min="0"
					max="200"
					value={Math.round(sound.volume * 100)}
					onchange={(e) => volumeSelection(model!, Number(e.currentTarget.value) / 100)}
				/>
				<span>%</span>
			</div>
			<div class="chips">
				<button type="button" onclick={() => volumeSelection(model!, 0)}>Mute</button>
				<button type="button" onclick={() => volumeSelection(model!, 0.5)}>50%</button>
				<button type="button" onclick={() => volumeSelection(model!, 1)}>100%</button>
				<button type="button" onclick={() => volumeSelection(model!, 1.5)}>150%</button>
			</div>
			<p class="hint">
				Double-click the yellow line on a sound clip to add a volume point, drag points to fade in or out, double-click a point to remove it.
				{#if sound.envelope.length}This clip has {sound.envelope.length} {sound.envelope.length === 1 ? 'point' : 'points'}.{/if}
			</p>
			{#if sounds.some((c) => c.envelope.length)}
				<button type="button" class="wide" onclick={clearPoints}>Clear Volume Points</button>
			{/if}
		{/if}

		{#if clips.some((c) => c.link)}
			<button type="button" class="wide" onclick={() => unlinkSelection(model!)}>Unlink Picture and Sound</button>
			<p class="hint">Linked picture and sound move, trim and cut together.</p>
		{/if}
	</div>
{:else}
	<div class="panel">
		<p class="title">Edit</p>
		<dl>
			<dt>Length</dt>
			<dd>{formatTime(model.length, fps)}</dd>
			<dt>Clips</dt>
			<dd>{model.project.clips.length}</dd>
			<dt>File</dt>
			<dd title={model.projectPath ?? model.sourcePath}>{model.projectPath ? model.title : model.dirty ? 'Unsaved (Save writes a .ccvideo project)' : 'Not saved as a project'}</dd>
		</dl>
		<h3>Frame</h3>
		<div class="row">
			<input class="number wide-number" type="number" min="16" max="7680" value={model.project.width} onchange={(e) => setProject({ width: Number(e.currentTarget.value) })} title="Width" />
			<span>×</span>
			<input class="number wide-number" type="number" min="16" max="4320" value={model.project.height} onchange={(e) => setProject({ height: Number(e.currentTarget.value) })} title="Height" />
			<span>px</span>
		</div>
		<select
			class="wide"
			value=""
			onchange={(e) => {
				const preset = PRESETS[Number(e.currentTarget.value)];
				if (preset) setProject({ width: preset.w, height: preset.h });
				e.currentTarget.value = '';
			}}
		>
			<option value="">Frame size presets…</option>
			{#each PRESETS as p, i (p.label)}<option value={String(i)}>{p.label}</option>{/each}
		</select>
		<h3>Frame rate</h3>
		<div class="chips">
			{#each [24, 25, 30, 50, 60] as rate (rate)}
				<button type="button" class:active={model.project.fps === rate} onclick={() => setProject({ fps: rate })}>{rate} fps</button>
			{/each}
		</div>
		<p class="hint">Select a clip on the timeline to change its speed and volume. The export uses this frame size and rate; pictures that do not fit get black bars.</p>
	</div>
{/if}

<style>
	.panel {
		padding: var(--cc-space-2) var(--cc-space-3);
		font-size: var(--cc-font-size-sm);
		overflow: auto;
		height: 100%;
		box-sizing: border-box;
	}

	.title {
		margin: 0 0 var(--cc-space-2);
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 2px 10px;
		margin: 0;
	}

	dt {
		color: var(--cc-fg-muted);
	}

	dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	h3 {
		margin: var(--cc-space-3) 0 4px;
		font-size: var(--cc-font-size-xs);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--cc-fg-muted);
	}

	.row {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.row input[type='range'] {
		flex: 1;
		min-width: 0;
		accent-color: var(--cc-accent);
	}

	.number,
	select {
		height: 24px;
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		font: inherit;
	}

	.number {
		width: 58px;
	}

	.wide-number {
		width: 70px;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-top: 6px;
	}

	.chips button,
	.wide {
		padding: 2px 8px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg);
		font: inherit;
		font-size: var(--cc-font-size-xs);
		cursor: pointer;
	}

	.chips button:hover,
	.wide:hover {
		background: var(--cc-bg-hover);
	}

	.chips button.active {
		border-color: var(--cc-accent);
		color: var(--cc-accent);
	}

	.wide {
		display: block;
		width: 100%;
		margin-top: var(--cc-space-2);
		height: 26px;
	}

	.hint {
		margin: 6px 0 0;
		color: var(--cc-fg-subtle);
		font-size: var(--cc-font-size-xs);
	}
</style>

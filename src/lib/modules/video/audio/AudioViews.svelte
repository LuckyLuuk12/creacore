<script lang="ts">
	import Activity from '@lucide/svelte/icons/activity';
	import AudioLines from '@lucide/svelte/icons/audio-lines';
	import ChartNoAxes from '@lucide/svelte/icons/chart-no-axes-column';
	import Gauge from '@lucide/svelte/icons/gauge';
	import Music from '@lucide/svelte/icons/music';
	import { getApp } from '#lib/app/app-context.ts';
	import Hideable from '#lib/shell/customize/Hideable.svelte';
	import HideableGroup from '#lib/shell/customize/HideableGroup.svelte';
	import { assetOf, clipEnd, trackOf } from '../timeline';
	import type { VideoModel } from '../video-model.svelte';
	import { fileTime } from './axis';
	import LiveView from './LiveView.svelte';
	import NotesView from './NotesView.svelte';
	import { chordName, HOP, noteName, type Heard, type Naming } from './notes';
	import { heardIn, LONGEST } from './sound';
	import TimeView from './TimeView.svelte';
	import { shiftAt } from './tune';
	import { shownViews, toggleView, VIEWS, type AudioViewId } from './views';

	/** The main part of the editor for sound: one or more ways to look at the track that is being worked on. */
	let { model }: { model: VideoModel } = $props();
	const app = getApp();
	const ICONS = { waveform: AudioLines, notes: Music, spectrogram: Activity, loudness: Gauge, live: ChartNoAxes };

	const shown = $derived(shownViews(app.settings));
	const track = $derived.by(() => {
		const { project } = model;
		const sound = project.tracks.filter((t) => t.kind === 'audio');
		const chosen = project.clips.find((c) => model.selection.includes(c.id));
		const own = chosen && trackOf(project, chosen);
		return own?.kind === 'audio' ? own : (sound.find((t) => project.clips.some((c) => c.trackId === t.id)) ?? sound[0]);
	});
	const all = $derived(model.project.clips.filter((c) => c.trackId === track?.id));
	const clips = $derived(all.filter((c) => (assetOf(model.project, c)?.duration ?? 0) <= LONGEST && !model.missing.includes(c.assetId)));

	function click(id: AudioViewId, event: MouseEvent) {
		toggleView(app.settings, id, event.ctrlKey || event.metaKey || event.shiftKey);
	}

	// The note at the playhead, in every view.
	const naming = $derived(app.settings.get('audio.noteNames') as Naming);
	const current = $derived(clips.find((c) => model.time >= c.start && model.time < clipEnd(c)));
	const path = $derived(current && assetOf(model.project, current)?.path);
	let heard = $state.raw<Heard>();
	$effect(() => {
		let here = true;
		heard = undefined;
		if (path) void heardIn(path, Number(app.settings.get('audio.a4')) || 440).then((h) => here && (heard = h), () => {});
		return () => {
			here = false;
		};
	});
	const now = $derived.by(() => {
		if (!current || !heard) return undefined;
		const t = fileTime(current, model.time);
		const shift = shiftAt(current.tune, t) / 100;
		const pitch = heard.curve[Math.round(t / HOP)];
		const chord = heard.chords.find((c) => t >= c.from && t < c.to);
		return { pitch: pitch ? pitch + shift : undefined, chord: chord && chordName(chord, naming, Math.round(shift)) };
	});
	const off = $derived(now?.pitch === undefined ? 0 : Math.round((now.pitch - Math.round(now.pitch)) * 100));
</script>

<div class="views">
	<HideableGroup group="audio.views" label="Sound Views">
		<div class="bar">
			<div class="tabs">
				{#each VIEWS as v (v.id)}
					{@const Icon = ICONS[v.id]}
					<Hideable id="audio.view.{v.id}" label={v.label}>
						<button type="button" aria-pressed={shown.includes(v.id)} title="{v.description} Ctrl or Shift and click shows it next to the others." onclick={(e) => click(v.id, e)}><Icon size={14} />{v.label}</button>
					</Hideable>
				{/each}
			</div>
			{#if model.project.tracks.length > 1 && track}<span class="track">{track.name}</span>{/if}
			<span class="grow"></span>
			<Hideable id="audio.now" label="Note Now">
				<div class="now" title="The note and the chord at the playhead">
					<span class="chord">{now?.chord ?? ''}</span>
					<b>{now?.pitch === undefined ? '–' : noteName(now.pitch, naming)}</b>
					<span class="needle" class:quiet={now?.pitch === undefined}><i style:left="{50 + off}%"></i></span>
					<span class="cents">{now?.pitch === undefined ? '' : `${off > 0 ? '+' : ''}${off} cents`}</span>
				</div>
			</Hideable>
		</div>
	</HideableGroup>
	<div class="stack">
		{#if !all.length}
			<p>{model.loaded ? 'Drag a sound from the Explorer or the Media panel onto the timeline.' : 'Opening…'}</p>
		{:else if !clips.length}
			<p>{model.missing.length ? 'The sound is not where it was. Find it in the Media panel.' : 'Sounds longer than an hour are played and edited on the timeline, without these views.'}</p>
		{:else}
			{#each shown as id (id)}
				<section class:big={id === 'notes'} aria-label={VIEWS.find((v) => v.id === id)?.label}>
					{#if id === 'notes'}<NotesView {model} {clips} />{:else if id === 'live'}<LiveView {model} />{:else}<TimeView {model} {clips} kind={id} />{/if}
				</section>
			{/each}
		{/if}
	</div>
</div>

<style>
	.views {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		font-size: var(--cc-font-size-xs);
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--cc-space-2);
		min-height: 32px;
		padding: 0 var(--cc-space-2);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
	}
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
	}
	.tabs button {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 24px;
		padding: 0 9px;
		border: none;
		border-radius: var(--cc-radius-sm);
		background: transparent;
		color: var(--cc-fg-muted);
		font: inherit;
		cursor: pointer;
	}
	.tabs button:hover {
		background: var(--cc-bg-hover);
	}
	.tabs button[aria-pressed='true'] {
		background: var(--cc-bg-active);
		color: var(--cc-fg);
	}
	.track {
		color: var(--cc-fg-subtle);
	}
	.grow {
		flex: 1;
	}
	.now {
		display: flex;
		align-items: center;
		gap: 8px;
		font-variant-numeric: tabular-nums;
	}
	.now b {
		min-width: 2.4em;
		color: var(--cc-fg);
		font-size: var(--cc-font-size-lg);
		text-align: center;
	}
	.chord {
		min-width: 2.5em;
		text-align: right;
	}
	.needle {
		position: relative;
		width: 90px;
		height: 8px;
		border-radius: 4px;
		background: linear-gradient(90deg, transparent calc(50% - 0.5px), var(--cc-fg-subtle) calc(50% - 0.5px) calc(50% + 0.5px), transparent calc(50% + 0.5px)), var(--cc-bg-input);
	}
	.needle i {
		position: absolute;
		top: -2px;
		width: 3px;
		height: 12px;
		margin-left: -1.5px;
		border-radius: 2px;
		background: var(--cc-accent);
	}
	.quiet i {
		display: none;
	}
	.cents {
		min-width: 5.5em;
	}
	.stack {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-height: 0;
	}
	section {
		flex: 1;
		min-height: 0;
	}
	section.big {
		flex: 2.4;
	}
	section + section {
		border-top: var(--cc-border-width) solid var(--cc-border-strong);
	}
	p {
		margin: auto;
		padding: var(--cc-space-3);
		color: var(--cc-fg-muted);
	}
</style>

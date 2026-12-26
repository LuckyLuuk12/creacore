<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { soundBands } from '../analysis';
	import { assetOf, formatTime, setVolume, type Clip } from '../timeline';
	import type { VideoModel } from '../video-model.svelte';
	import { clipAt, colorsOf, drawGrid, fileTime, prepare, timeOf, volumeAt, wheel, xOf } from './axis';
	import { DB_LINES, drawBands, drawLoudness, drawSpectrum, drawWave, FREQUENCIES, frequencyY, loudnessY, yFrequency } from './draw';
	import { noteName, pitchOf, type Naming } from './notes';
	import { loudnessOf, monoOf, spectrumOf } from './sound';
	import type { Loudness } from './work';

	/** A view of the sound along the timeline: wave, spectrum or loudness. Click or drag to move the playhead. */
	let { model, clips, kind }: { model: VideoModel; clips: Clip[]; kind: 'waveform' | 'spectrogram' | 'loudness' } = $props();
	const app = getApp();

	let canvas = $state<HTMLCanvasElement>();
	let width = $state(0);
	let height = $state(0);
	let samples = $state.raw<Record<string, Float32Array>>({});
	let bands = $state.raw<Record<string, Uint8Array>>({});
	let spectra = $state.raw<Record<string, Uint8Array>>({});
	let louds = $state.raw<Record<string, Loudness>>({});
	let failed = $state(false);
	let hover = $state<{ x: number; y: number }>();

	const colored = $derived(app.settings.get('audio.waveColors') === 'bands');
	const target = $derived(Number(app.settings.get('audio.loudnessTarget')));
	const paths = $derived([...new Set(clips.map((c) => assetOf(model.project, c)?.path).filter((p) => p !== undefined))]);
	const pathOf = (c: Clip) => assetOf(model.project, c)?.path ?? '';

	$effect(() => {
		failed = false;
		const bad = () => (failed = true);
		for (const path of paths) {
			if (kind === 'waveform' && colored) void soundBands(path).then((d) => (d ? (bands = { ...bands, [path]: d }) : bad()));
			else if (kind === 'waveform') void monoOf(path).then((d) => (samples = { ...samples, [path]: d }), bad);
			else if (kind === 'spectrogram') void spectrumOf(path).then((d) => (spectra = { ...spectra, [path]: d }), bad);
			else void loudnessOf(path).then((d) => (louds = { ...louds, [path]: d }), bad);
		}
	});
	const ready = $derived(paths.every((p) => (kind === 'waveform' ? (colored ? bands : samples) : kind === 'spectrogram' ? spectra : louds)[p]));

	$effect(() => {
		if (!canvas || !width || !height) return;
		void app.settings.get('workbench.colorTheme');
		const g = prepare(canvas, width, height);
		const colors = colorsOf(canvas);
		drawGrid(g, model, width, height, colors.border);
		if (kind === 'waveform' && !colored) {
			g.fillStyle = colors.border;
			for (const db of DB_LINES) for (const side of [-1, 1]) g.fillRect(0, Math.round(height / 2 + side * 10 ** (db / 20) * (height / 2 - 4)), width, 1);
		}
		for (const clip of clips) {
			const path = pathOf(clip);
			const area = { model, clip, width, height, colors };
			if (kind === 'waveform' && colored && bands[path]) drawBands(g, area, bands[path]);
			else if (kind === 'waveform' && samples[path]) drawWave(g, area, samples[path]);
			else if (kind === 'spectrogram' && spectra[path]) drawSpectrum(g, area, spectra[path]);
			else if (kind === 'loudness' && louds[path]) drawLoudness(g, area, louds[path], target);
		}
		if (kind === 'loudness') {
			g.fillStyle = colors.fg;
			g.fillRect(0, Math.round(loudnessY(target, height)), width, 1);
		}
	});

	const marks = $derived.by(() => {
		if (kind === 'waveform' && colored) return ['Treble', 'Mids', 'Bass'].map((label, i) => ({ label, y: (height * (i * 2 + 1)) / 6 }));
		if (kind === 'waveform') return DB_LINES.filter((_, i) => height > 120 || i % 2 === 0).map((db) => ({ label: `${db} dB`, y: Math.max(7, height / 2 - 10 ** (db / 20) * (height / 2 - 4)) }));
		if (kind === 'spectrogram') return FREQUENCIES.map((f) => ({ label: f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`, y: frequencyY(f, height) }));
		return [0, -12, -24, -36].map((v) => ({ label: `${v}`, y: Math.max(7, loudnessY(v, height)) }));
	});

	/** What is under the pointer, in words. */
	const read = $derived.by(() => {
		if (!hover) return undefined;
		const time = timeOf(model, hover.x);
		const at = formatTime(time, 100);
		const clip = clipAt(clips, time);
		if (kind === 'spectrogram') {
			const f = yFrequency(hover.y, height);
			return `${at} · ${Math.round(f)} Hz · ${noteName(pitchOf(f, Number(app.settings.get('audio.a4'))), app.settings.get('audio.noteNames') as Naming)}`;
		}
		if (kind === 'loudness' && clip) {
			const v = (louds[pathOf(clip)]?.short[Math.floor(fileTime(clip, time) * 10)] ?? -70) + 20 * Math.log10(Math.max(1e-4, volumeAt(clip, time)));
			return `${at} · ${v <= -60 ? 'silent' : `${v.toFixed(1)} LUFS`}`;
		}
		return at;
	});

	/** The first clip's loudness over its whole length, with its volume. */
	const whole = $derived.by(() => {
		const clip = clips.find((c) => model.selection.includes(c.id)) ?? clips[0];
		const data = clip && louds[pathOf(clip)];
		if (!clip || !data || !Number.isFinite(data.whole)) return undefined;
		const add = 20 * Math.log10(Math.max(1e-4, clip.volume));
		return { clip, value: data.whole + add, peak: data.peak + add };
	});
	function match() {
		if (whole) model.apply(setVolume(model.project, [whole.clip.id], whole.clip.volume * 10 ** ((target - whole.value) / 20)), 'Match Loudness');
	}

	let scrubbing = false;
	const seek = (event: PointerEvent) => (model.time = Math.min(model.length, timeOf(model, event.clientX - canvas!.getBoundingClientRect().left)));
	function ondown(event: PointerEvent) {
		if (event.button !== 0) return;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		model.focusTimeline?.();
		scrubbing = true;
		seek(event);
	}
	function onmove(event: PointerEvent) {
		const box = canvas!.getBoundingClientRect();
		hover = { x: event.clientX - box.left, y: event.clientY - box.top };
		if (scrubbing) seek(event);
	}
</script>

<div class="view">
	<div class="gutter" style:width="{model.headerWidth}px">
		{#each marks as m (m.label)}{#if m.y < height - 4}<span style:top="{m.y}px">{m.label}</span>{/if}{/each}
	</div>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="area"
		bind:clientWidth={width}
		bind:clientHeight={height}
		onpointerdown={ondown}
		onpointermove={onmove}
		onpointerup={() => (scrubbing = false)}
		onpointercancel={() => (scrubbing = false)}
		onpointerleave={() => (hover = undefined)}
		onwheel={(e) => wheel(model, e, e.clientX - canvas!.getBoundingClientRect().left, app.settings.get('audio.wheelZoom')) && e.preventDefault()}
	>
		<canvas bind:this={canvas} style:width="{width}px" style:height="{height}px"></canvas>
		<div class="playhead" style:left="{xOf(model, model.time)}px"></div>
		{#if read}<span class="read">{read}</span>{/if}
		{#if failed}<p>This sound cannot be read here.</p>{:else if !ready && paths.length}<p>Reading the sound…</p>{/if}
		{#if kind === 'loudness' && whole}
			<div class="whole" role="note" onpointerdown={(e) => e.stopPropagation()}>
				<b>{whole.value.toFixed(1)} LUFS</b> whole, peak {whole.peak.toFixed(1)} dB
				<button type="button" title="Changes the clip's volume so that the whole of it is this loud" onclick={match}>Match {target} LUFS</button>
			</div>
		{/if}
	</div>
</div>

<style>
	.view {
		display: flex;
		width: 100%;
		height: 100%;
		min-height: 0;
		font-size: var(--cc-font-size-xs);
	}
	.gutter {
		position: relative;
		flex: none;
		box-sizing: border-box;
		overflow: hidden;
		border-right: var(--cc-border-width) solid var(--cc-border);
		background: var(--cc-bg-panel);
		color: var(--cc-fg-subtle);
	}
	.gutter span {
		position: absolute;
		right: 6px;
		transform: translateY(-50%);
	}
	.area {
		position: relative;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		touch-action: none;
	}
	canvas {
		position: absolute;
		inset: 0;
	}
	.playhead {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 1px;
		background: var(--cc-danger);
		pointer-events: none;
	}
	.read,
	.whole {
		position: absolute;
		top: 4px;
		right: 6px;
		padding: 2px 6px;
		border-radius: var(--cc-radius-sm);
		background: color-mix(in srgb, var(--cc-bg-elevated) 85%, transparent);
		color: var(--cc-fg);
		font-variant-numeric: tabular-nums;
	}
	.read {
		pointer-events: none;
	}
	.whole {
		top: auto;
		bottom: 4px;
	}
	.whole button {
		margin-left: 6px;
		border: var(--cc-border-width) solid var(--cc-border);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-input);
		color: var(--cc-fg);
		font: inherit;
		cursor: pointer;
	}
	p {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		margin: 0;
		color: var(--cc-fg-muted);
		pointer-events: none;
	}
</style>

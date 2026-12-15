<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import Plus from '@lucide/svelte/icons/plus';
	import {
		addTrack,
		assetOf,
		clipEnd,
		clipLength,
		clipName,
		gainAt,
		gainToLevel,
		levelToGain,
		move,
		setEnvelope,
		setVolume,
		snap,
		split,
		toggleTrack,
		trimEnd,
		trimStart,
		withLinked,
		type Clip,
		type Project,
		type Track
	} from './timeline';
	import { PATHS_MIME } from './media';
	import type { VideoModel } from './video-model.svelte';

	/**
	 * Tracks and clips. Drag a clip to move it (up or down to another track),
	 * its edges to trim, the line on a sound clip to change its volume.
	 * Double-click the line to add a volume point, which can be dragged;
	 * double-click a point to remove it. Ctrl+wheel zooms.
	 */
	let { model }: { model: VideoModel } = $props();
	const app = getApp();

	const HEADER = 128;
	const RULER = 24;
	const LANE = 56;
	const EDGE = 6;
	const SNAP_PX = 8;

	let scroller = $state<HTMLDivElement>();
	let scrollLeft = $state(0);
	let viewWidth = $state(800);
	let hover = $state<{ x: number; clip?: string }>();
	let dropAt = $state<number>();

	/** Top track drawn first: the highest video track, down to the first audio track and on. */
	const lanes = $derived([...model.project.tracks.filter((t) => t.kind === 'video')].reverse().concat(model.project.tracks.filter((t) => t.kind === 'audio')));
	const laneIndex = $derived(new Map(lanes.map((t, i) => [t.id, i])));
	const selected = $derived(withLinked(model.project, model.selection));
	const contentWidth = $derived(Math.max(viewWidth - HEADER, (model.length + 30) * model.scale));

	$effect(() => {
		model.viewWidth = viewWidth - HEADER;
	});

	const STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
	const step = $derived(STEPS.find((s) => s * model.scale >= 72) ?? 600);
	const ticks = $derived.by(() => {
		const first = Math.floor(scrollLeft / model.scale / step) * step;
		const last = (scrollLeft + viewWidth) / model.scale;
		const out: number[] = [];
		for (let t = first; t <= last; t += step) out.push(Math.round(t * 1000) / 1000);
		return out;
	});

	function label(t: number): string {
		const m = Math.floor(t / 60);
		const s = t % 60;
		const sec = step < 1 ? s.toFixed(step < 0.5 ? 2 : 1) : String(Math.round(s));
		return `${m}:${sec.padStart(step < 1 ? (step < 0.5 ? 5 : 4) : 2, '0')}`;
	}

	/** Timeline time under a pointer. */
	function timeAt(clientX: number): number {
		const box = scroller!.getBoundingClientRect();
		return Math.max(0, (clientX - box.left - HEADER + scroller!.scrollLeft) / model.scale);
	}

	function laneAt(clientY: number): Track | undefined {
		const box = scroller!.getBoundingClientRect();
		const i = Math.floor((clientY - box.top - RULER + scroller!.scrollTop) / LANE);
		return lanes[i];
	}

	const snapTo = (p: Project, t: number, exclude: Set<string>) => (model.snapping ? snap(p, t, SNAP_PX / model.scale, exclude, model.playing ? undefined : model.time) : t);

	// ---- dragging ----------------------------------------------------------------

	type Drag =
		| { kind: 'scrub' }
		| { kind: 'move'; id: string; x: number; y: number; base: Project; moved: boolean }
		| { kind: 'trim'; side: 'start' | 'end'; id: string; base: Project }
		| { kind: 'volume'; id: string; y: number; base: Project; volume: number }
		| { kind: 'point'; id: string; index: number; x: number; base: Project };
	let drag: Drag | undefined;

	/** Gain shown at a height inside a sound clip's lane. */
	// The line's height follows the volume level: 100% in the middle, louder ones in decibel steps above.
	const gainAtY = (y: number) => levelToGain(1 - y / (LANE - 18));
	const yOfGain = (g: number) => (1 - gainToLevel(g)) * (LANE - 18);

	function ondown(event: PointerEvent) {
		if (event.button !== 0) return;
		const target = event.target as HTMLElement;
		const clipEl = target.closest<HTMLElement>('[data-clip]');
		const id = clipEl?.dataset.clip;
		const clip = model.project.clips.find((c) => c.id === id);
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		model.focusTimeline?.();

		if (!clip) {
			// Empty space or the ruler: move the playhead and follow the pointer.
			if (!event.shiftKey && !event.ctrlKey) model.selection = [];
			model.playing = false;
			model.time = timeAt(event.clientX);
			drag = { kind: 'scrub' };
			return;
		}
		if (model.tool === 'cut') {
			const time = snapTo(model.project, timeAt(event.clientX), new Set());
			const result = split(model.project, withLinked(model.project, [clip.id]), time);
			if (result.ids.length) {
				model.apply(result.project, 'Cut');
				model.selection = result.ids;
			}
			return;
		}
		// Selection: Shift or Ctrl adds and removes, a plain click keeps a group that holds the clip.
		if (event.shiftKey || event.ctrlKey || event.metaKey) {
			model.selection = model.selection.includes(clip.id) ? model.selection.filter((x) => x !== clip.id) : [...model.selection, clip.id];
		} else if (!selected.has(clip.id)) {
			model.selection = [clip.id];
		}
		const point = target.closest<HTMLElement>('[data-point]');
		if (point) {
			drag = { kind: 'point', id: clip.id, index: Number(point.dataset.point), x: event.clientX, base: model.project };
			return;
		}
		if (target.closest('[data-line]')) {
			drag = { kind: 'volume', id: clip.id, y: event.clientY, base: model.project, volume: clip.volume };
			return;
		}
		const box = clipEl!.getBoundingClientRect();
		if (event.clientX - box.left < EDGE) drag = { kind: 'trim', side: 'start', id: clip.id, base: model.project };
		else if (box.right - event.clientX < EDGE) drag = { kind: 'trim', side: 'end', id: clip.id, base: model.project };
		else drag = { kind: 'move', id: clip.id, x: event.clientX, y: event.clientY, base: model.project, moved: false };
	}

	function onmove(event: PointerEvent) {
		const clipEl = (event.target as HTMLElement).closest<HTMLElement>('[data-clip]');
		hover = { x: event.clientX, clip: clipEl?.dataset.clip };
		if (!drag) return;
		if (drag.kind === 'scrub') {
			model.time = timeAt(event.clientX);
			return;
		}
		const base = drag.base;
		const id = drag.id;
		const clip = base.clips.find((c) => c.id === id);
		if (!clip) return;
		if (drag.kind === 'move') {
			const dx = event.clientX - drag.x;
			const dy = event.clientY - drag.y;
			if (!drag.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
			drag.moved = true;
			const ids = withLinked(base, selected.has(clip.id) ? selected : [clip.id]);
			let start = clip.start + dx / model.scale;
			// Either edge of the dragged clip snaps.
			const snapped = snapTo(base, start, ids);
			if (snapped !== start) start = snapped;
			else start = snapTo(base, start + clipLength(clip), ids) - clipLength(clip);
			const lanesMoved = Math.round(dy / LANE);
			const kind = base.tracks.find((t) => t.id === clip.trackId)?.kind;
			// Video tracks are drawn top to bottom from the highest, audio tracks from the first.
			const shift = kind === 'video' ? -lanesMoved : lanesMoved;
			model.preview(move(base, ids, start - clip.start, shift));
		} else if (drag.kind === 'trim') {
			const time = snapTo(base, timeAt(event.clientX), withLinked(base, [clip.id]));
			model.preview(drag.side === 'start' ? trimStart(base, clip.id, time) : trimEnd(base, clip.id, time));
		} else if (drag.kind === 'volume') {
			const level = gainToLevel(drag.volume) + (drag.y - event.clientY) / (LANE - 18);
			// Rounded to whole percents.
			model.preview(setVolume(base, [clip.id], Math.round(levelToGain(level) * 100) / 100));
		} else if (drag.kind === 'point') {
			const index = drag.index;
			const box = scroller!.querySelector<HTMLElement>(`[data-clip="${clip.id}"] svg`)!.getBoundingClientRect();
			// Moved by the pointer's travel: points at the ends are drawn a little inside the clip.
			const t = (clip.envelope[index]?.t ?? 0) + (event.clientX - drag.x) / model.scale;
			const shown = gainAtY(event.clientY - box.top);
			const envelope = clip.envelope.map((v, i) => (i === index ? { t, gain: shown / Math.max(clip.volume, 0.01) } : v));
			model.preview(setEnvelope(base, clip.id, envelope));
		}
	}

	const LABELS = { move: 'Move Clips', trim: 'Trim Clip', volume: 'Change Volume', point: 'Move Volume Point' } as const;

	function onup() {
		if (drag && drag.kind !== 'scrub') model.commit(LABELS[drag.kind]);
		drag = undefined;
	}

	function ondblclick(event: MouseEvent) {
		// Pointer capture sends the event to the surface; the element under the pointer is what counts.
		const target = (document.elementFromPoint(event.clientX, event.clientY) ?? event.target) as HTMLElement;
		const id = target.closest<HTMLElement>('[data-clip]')?.dataset.clip;
		const clip = model.project.clips.find((c) => c.id === id);
		if (!clip || model.tool !== 'select') return;
		const point = target.closest<HTMLElement>('[data-point]');
		if (point) {
			const index = Number(point.dataset.point);
			model.apply(setEnvelope(model.project, clip.id, clip.envelope.filter((_, i) => i !== index)), 'Remove Volume Point');
			return;
		}
		if (!target.closest('[data-line], .sound')) return;
		const svg = target.closest('[data-clip]')!.querySelector('svg')!.getBoundingClientRect();
		const t = (event.clientX - svg.left) / model.scale;
		// The first point comes with points at both ends, so dragging one makes a fade rather than moving the whole line.
		const ends = clip.envelope.length ? [] : [{ t: 0, gain: 1 }, { t: clipLength(clip), gain: 1 }];
		model.apply(setEnvelope(model.project, clip.id, [...clip.envelope, ...ends, { t, gain: gainAt(clip.envelope, t) }]), 'Add Volume Point');
	}

	function onwheel(event: WheelEvent) {
		if (!event.ctrlKey && !event.metaKey) return;
		event.preventDefault();
		const t = timeAt(event.clientX);
		const offset = event.clientX - scroller!.getBoundingClientRect().left - HEADER;
		model.scale = Math.min(800, Math.max(2, model.scale * (event.deltaY < 0 ? 1.2 : 1 / 1.2)));
		queueMicrotask(() => scroller && (scroller.scrollLeft = t * model.scale - offset));
	}

	// Keeps the playhead in view while playing.
	$effect(() => {
		const x = model.time * model.scale;
		if (!scroller || !model.playing) return;
		const width = viewWidth - HEADER;
		if (x > scroller.scrollLeft + width - 20 || x < scroller.scrollLeft) scroller.scrollLeft = x - 40;
	});

	// ---- dropping files ----------------------------------------------------------

	function ondragover(event: DragEvent) {
		if (!event.dataTransfer?.types.includes(PATHS_MIME)) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = 'copy';
		dropAt = timeAt(event.clientX);
	}

	function ondrop(event: DragEvent) {
		const raw = event.dataTransfer?.getData(PATHS_MIME);
		dropAt = undefined;
		if (!raw) return;
		event.preventDefault();
		const paths = JSON.parse(raw) as string[];
		const time = snapTo(model.project, timeAt(event.clientX), new Set());
		const track = laneAt(event.clientY);
		model.addMedia(paths, { time, trackId: track?.id }).catch((error) => app.notifications.error('Some files could not be added', error.message));
	}

	// ---- drawing -----------------------------------------------------------------

	function envelopePath(clip: Clip): string {
		const length = clipLength(clip);
		const first = clip.envelope[0];
		const last = clip.envelope[clip.envelope.length - 1];
		const points = first && last ? [{ t: 0, gain: first.gain }, ...clip.envelope, { t: length, gain: last.gain }] : [{ t: 0, gain: 1 }, { t: length, gain: 1 }];
		return points.map((p, i) => `${i ? 'L' : 'M'}${(p.t * model.scale).toFixed(1)},${yOfGain(p.gain * clip.volume).toFixed(1)}`).join(' ');
	}

	const isSound = (clip: Clip) => model.project.tracks.find((t) => t.id === clip.trackId)?.kind === 'audio';
	const cutX = $derived(model.tool === 'cut' && hover?.clip && scroller ? hover.x - scroller.getBoundingClientRect().left + scroller.scrollLeft - HEADER : undefined);
</script>

<div
	class="timeline"
	class:cutting={model.tool === 'cut'}
	bind:this={scroller}
	bind:clientWidth={viewWidth}
	onscroll={() => (scrollLeft = scroller!.scrollLeft)}
	onwheel={onwheel}
	ondragover={ondragover}
	ondragleave={() => (dropAt = undefined)}
	ondrop={ondrop}
	role="application"
	aria-label="Timeline"
>
	<div class="content" style:width="{contentWidth + HEADER}px" style:height="{RULER + lanes.length * LANE + 30}px">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="surface" style:left="{HEADER}px" style:width="{contentWidth}px" onpointerdown={ondown} onpointermove={onmove} onpointerup={onup} onpointercancel={onup} ondblclick={ondblclick} onpointerleave={() => (hover = undefined)}>
			<div class="ruler">
				{#each ticks as t (t)}
					<span class="tick" style:left="{t * model.scale}px">{label(t)}</span>
				{/each}
			</div>
			{#each lanes as track, i (track.id)}
				<div class="lane" class:off={track.off} class:audio={track.kind === 'audio'} style:top="{RULER + i * LANE}px"></div>
			{/each}
			{#each model.project.clips as clip (clip.id)}
				{@const asset = assetOf(model.project, clip)}
				{@const lane = laneIndex.get(clip.trackId) ?? 0}
				{@const sound = isSound(clip)}
				<div
					class="clip {sound ? 'sound' : clip.text ? 'text' : asset?.kind === 'image' ? 'image' : 'picture'}"
					class:selected={selected.has(clip.id)}
					class:linked={!!clip.link}
					data-clip={clip.id}
					style:left="{clip.start * model.scale}px"
					style:width="{Math.max(2, clipLength(clip) * model.scale)}px"
					style:top="{RULER + lane * LANE + 3}px"
					style:height="{LANE - 6}px"
					title={`${clipName(model.project, clip)}${clip.speed !== 1 ? ` (${clip.speed}×)` : ''}`}
				>
					<span class="name">{clip.text ? 'T · ' : ''}{clipName(model.project, clip)}{#if clip.speed !== 1}<b>{clip.speed}×</b>{/if}</span>
					<!-- Trim handles under the volume line, so points at the ends can still be dragged. -->
					<span class="edge start"></span>
					<span class="edge end"></span>
					{#if sound}
						<svg class="volume" width={clipLength(clip) * model.scale} height={LANE - 18} aria-hidden="true">
							<path d={envelopePath(clip)} class="hit" data-line="" />
							<path d={envelopePath(clip)} class="line" />
							{#each clip.envelope as point, index (index)}
								<circle data-point={index} cx={Math.min(Math.max(point.t * model.scale, 4), clipLength(clip) * model.scale - 4)} cy={yOfGain(point.gain * clip.volume)} r="4" />
							{/each}
						</svg>
						<span class="level">{Math.round(clip.volume * 100)}%</span>
					{/if}
				</div>
			{/each}
			{#if cutX !== undefined}
				<div class="cut-line" style:left="{cutX}px"></div>
			{/if}
			{#if dropAt !== undefined}
				<div class="drop-line" style:left="{dropAt * model.scale}px"></div>
			{/if}
			<div class="playhead" style:left="{model.time * model.scale}px"></div>
		</div>
		<div class="headers" style:width="{HEADER}px">
			<div class="corner"></div>
			{#each lanes as track (track.id)}
				<div class="header" class:off={track.off}>
					<span>{track.name}</span>
					<button
						type="button"
						class="toggle"
						title={track.kind === 'video' ? (track.off ? 'Show Track' : 'Hide Track') : track.off ? 'Unmute Track' : 'Mute Track'}
						onclick={() => model.apply(toggleTrack(model.project, track.id), track.kind === 'video' ? 'Show or Hide Track' : 'Mute or Unmute Track')}
					>
						{#if track.kind === 'video'}
							{#if track.off}<EyeOff size={14} />{:else}<Eye size={14} />{/if}
						{:else if track.off}<VolumeX size={14} />{:else}<Volume2 size={14} />{/if}
					</button>
				</div>
			{/each}
			<div class="add">
				<button type="button" title="Add Video Track" onclick={() => model.apply(addTrack(model.project, 'video'), 'Add Track')}><Plus size={12} /> Video</button>
				<button type="button" title="Add Audio Track" onclick={() => model.apply(addTrack(model.project, 'audio'), 'Add Track')}><Plus size={12} /> Audio</button>
			</div>
		</div>
	</div>
</div>

<style>
	.timeline {
		position: relative;
		height: 100%;
		overflow: auto;
		background: var(--cc-bg-editor);
		user-select: none;
		font-size: var(--cc-font-size-xs);
	}

	.content {
		position: relative;
		min-height: 100%;
	}

	.headers {
		position: sticky;
		left: 0;
		top: 0;
		z-index: 3;
		background: var(--cc-bg-panel);
		border-right: var(--cc-border-width) solid var(--cc-border);
		min-height: 100%;
	}

	.corner {
		position: sticky;
		top: 0;
		height: 24px;
		background: var(--cc-bg-panel);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
	}

	.header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 56px;
		padding: 0 6px 0 10px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		box-sizing: border-box;
	}

	.header.off span {
		opacity: 0.5;
	}

	.toggle,
	.add button {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		border: none;
		background: transparent;
		color: var(--cc-fg-muted);
		border-radius: var(--cc-radius-sm);
		padding: 3px;
		cursor: pointer;
		font: inherit;
	}

	.toggle:hover,
	.add button:hover {
		background: var(--cc-bg-hover);
		color: var(--cc-fg);
	}

	.add {
		display: flex;
		gap: 4px;
		padding: 4px 6px;
	}

	.surface {
		position: absolute;
		top: 0;
		bottom: 0;
	}

	.ruler {
		position: sticky;
		top: 0;
		height: 24px;
		z-index: 2;
		background: var(--cc-bg-panel);
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		cursor: pointer;
	}

	.tick {
		position: absolute;
		top: 0;
		bottom: 0;
		padding: 5px 0 0 4px;
		border-left: 1px solid var(--cc-border-strong);
		color: var(--cc-fg-subtle);
		white-space: nowrap;
	}

	.lane {
		position: absolute;
		left: 0;
		right: 0;
		height: 56px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		box-sizing: border-box;
	}

	.lane.audio {
		background: color-mix(in srgb, var(--cc-bg-sunken) 40%, transparent);
	}

	.lane.off {
		background: repeating-linear-gradient(135deg, transparent 0 8px, color-mix(in srgb, var(--cc-fg) 4%, transparent) 8px 16px);
	}

	.clip {
		--tone: #4c7bd9;
		position: absolute;
		box-sizing: border-box;
		border-radius: var(--cc-radius-sm);
		border: 1px solid color-mix(in srgb, var(--tone) 80%, #000);
		background: color-mix(in srgb, var(--tone) 45%, var(--cc-bg-editor));
		color: var(--cc-fg);
		overflow: hidden;
		cursor: grab;
	}

	.clip.image {
		--tone: #9a5fd0;
	}

	.clip.text {
		--tone: #d08a2e;
	}

	.clip.sound {
		--tone: #3d9b6b;
	}

	.clip.selected {
		border-color: var(--cc-accent);
		box-shadow: inset 0 0 0 1px var(--cc-accent);
		background: color-mix(in srgb, var(--tone) 65%, var(--cc-bg-editor));
	}

	.cutting .clip {
		cursor: col-resize;
	}

	.name {
		position: absolute;
		left: 6px;
		right: 6px;
		top: 2px;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		pointer-events: none;
	}

	.name b {
		margin-left: 6px;
		padding: 0 4px;
		border-radius: 3px;
		background: color-mix(in srgb, #000 35%, transparent);
		font-weight: 600;
	}

	.level {
		position: absolute;
		right: 6px;
		bottom: 2px;
		color: var(--cc-fg-muted);
		pointer-events: none;
	}

	.volume {
		position: absolute;
		left: 0;
		top: 16px;
		overflow: visible;
	}

	.volume .line {
		fill: none;
		stroke: #f2d35b;
		stroke-width: 1.5;
		pointer-events: none;
	}

	.volume .hit {
		fill: none;
		stroke: transparent;
		stroke-width: 10;
		cursor: ns-resize;
	}

	.volume circle {
		fill: #f2d35b;
		stroke: #000;
		stroke-width: 1;
		cursor: move;
	}

	.cutting .volume .hit,
	.cutting .volume circle {
		pointer-events: none;
	}

	.edge {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 6px;
		cursor: ew-resize;
	}

	.edge.start {
		left: 0;
	}

	.edge.end {
		right: 0;
	}

	.clip.selected .edge {
		background: color-mix(in srgb, var(--cc-accent) 50%, transparent);
	}

	.cutting .edge {
		cursor: inherit;
		background: none !important;
	}

	.playhead,
	.cut-line,
	.drop-line {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 0;
		border-left: 2px solid #e5484d;
		pointer-events: none;
		z-index: 2;
	}

	.playhead::before {
		content: '';
		position: sticky;
		top: 0;
		display: block;
		width: 10px;
		height: 10px;
		margin-left: -6px;
		background: #e5484d;
		clip-path: polygon(0 0, 100% 0, 50% 100%);
	}

	.cut-line {
		border-left: 1px dashed var(--cc-fg);
	}

	.drop-line {
		border-left: 2px solid var(--cc-accent);
	}
</style>

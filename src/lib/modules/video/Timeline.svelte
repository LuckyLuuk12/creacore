<script lang="ts">
	import { getApp } from '#lib/app/app-context.ts';
	import { wheelFactor } from './audio/axis';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { placeCaptions } from './captions';
	import ClipVisual from './ClipVisual.svelte';
	import { StickySnap } from './snapping';
	import {
		addTrack,
		BANDS,
		canRemoveTrack,
		eqOf,
		removeTrack,
		setEq,
		type Band,
		assetOf,
		clipEnd,
		clipLength,
		clipName,
		gainAt,
		gainToLevel,
		formatTime,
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
	import { keepScroll } from '#lib/shell/keep-scroll.ts';

	/**
	 * Tracks and clips. Drag a clip to move it (up or down to another track),
	 * its edges to trim, the line on a sound clip to change its volume.
	 * Double-click the line to add a volume point, which can be dragged;
	 * double-click a point to remove it. Ctrl+wheel zooms. Right-click a
	 * clip to cut it there. The coloured B, M and T chips on a sound clip
	 * change its bass, mids and treble: drag them up or down. Edges and the
	 * cut line stick to the playhead once they reach it (`StickySnap`).
	 */
	let { model }: { model: VideoModel } = $props();
	const app = getApp();

	const HEADER_KEY = 'creacore.video.headerWidth';
	let header = $state(Math.min(360, Math.max(72, Number(globalThis.localStorage?.getItem(HEADER_KEY)) || 128)));
	const RULER = 24;
	const LANE = 56;
	const EDGE = 6;
	const SNAP_PX = 8;
	/** How far past the playhead the pointer must go to let go of it. */
	const RELEASE_PX = 24;
	const TOUCH_PX = 1.5;

	let scroller = $state<HTMLDivElement>();
	let scrollLeft = $state(0);
	let viewWidth = $state(800);
	let hover = $state<{ x: number; clip?: string }>();
	let dropAt = $state<number>();

	/** Top track drawn first: the highest video track, down to the first audio track and on. */
	const lanes = $derived([...model.project.tracks.filter((t) => t.kind === 'video')].reverse().concat(model.project.tracks.filter((t) => t.kind === 'audio')));
	const laneIndex = $derived(new Map(lanes.map((t, i) => [t.id, i])));
	const selected = $derived(withLinked(model.project, model.selection));
	const contentWidth = $derived(Math.max(viewWidth - header, (model.length + 30) * model.scale));

	$effect(() => {
		model.viewWidth = viewWidth - header;
		model.headerWidth = header;
		model.scrollLeft = scrollLeft;
	});
	$effect(() => {
		model.scrollTo = (left) => void (scroller && (scroller.scrollLeft = left));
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
		return Math.max(0, (clientX - box.left - header + scroller!.scrollLeft) / model.scale);
	}

	function laneAt(clientY: number): Track | undefined {
		const box = scroller!.getBoundingClientRect();
		const i = Math.floor((clientY - box.top - RULER + scroller!.scrollTop) / LANE);
		return lanes[i];
	}

	/** Snaps to clip edges and the start; the playhead has its own, sticky snapping. */
	const snapTo = (p: Project, t: number, exclude: Set<string>) => (model.snapping ? snap(p, t, SNAP_PX / model.scale, exclude) : t);
	const playhead = () => (model.snapping && !model.playing ? model.time : undefined);
	const sticky = (s: StickySnap, t: number) => s.apply(t, playhead(), TOUCH_PX / model.scale, RELEASE_PX / model.scale);

	const cutSnap = new StickySnap();
	const startSnap = new StickySnap();
	const endSnap = new StickySnap();
	let cutAt = $state<number>();
	let cutStuck = $state(false);

	/** Where a cut under the pointer goes: stuck to the playhead, or snapped to an edge. */
	function cutTime(clientX: number): number {
		const raw = timeAt(clientX);
		const held = sticky(cutSnap, raw);
		cutStuck = cutSnap.stuck;
		return cutSnap.stuck ? held : snapTo(model.project, raw, new Set());
	}

	function cutClip(clip: Clip, time: number) {
		const result = split(model.project, withLinked(model.project, [clip.id]), time);
		if (result.ids.length) {
			model.apply(result.project, 'Cut');
			model.selection = result.ids;
		}
	}

	// ---- dragging ----------------------------------------------------------------

	type Drag =
		| { kind: 'scrub' }
		| { kind: 'move'; id: string; x: number; y: number; base: Project; moved: boolean }
		| { kind: 'trim'; side: 'start' | 'end'; id: string; base: Project }
		| { kind: 'volume'; id: string; y: number; base: Project; volume: number }
		| { kind: 'point'; id: string; index: number; x: number; base: Project }
		| { kind: 'key'; id: string; index: number; x: number; base: Project }
		| { kind: 'eq'; id: string; band: Band; y: number; base: Project; value: number };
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
		const band = target.closest<HTMLElement>('[data-eq]')?.dataset.eq as Band | undefined;
		if (band) {
			model.selection = [clip.id];
			drag = { kind: 'eq', id: clip.id, band, y: event.clientY, base: model.project, value: eqOf(clip)[band] };
			return;
		}
		if (model.tool === 'cut') {
			cutClip(clip, cutTime(event.clientX));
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
		const key = target.closest<HTMLElement>('[data-key]');
		if (key) {
			const index = Number(key.dataset.key);
			model.playing = false;
			model.time = clip.start + (clip.keys?.[index]?.t ?? 0);
			drag = { kind: 'key', id: clip.id, index, x: event.clientX, base: model.project };
			return;
		}
		if (target.closest('[data-line]')) {
			drag = { kind: 'volume', id: clip.id, y: event.clientY, base: model.project, volume: clip.volume };
			return;
		}
		const box = clipEl!.getBoundingClientRect();
		if (event.clientX - box.left < EDGE) {
			drag = { kind: 'trim', side: 'start', id: clip.id, base: model.project };
			startSnap.reset(clip.start);
		} else if (box.right - event.clientX < EDGE) {
			drag = { kind: 'trim', side: 'end', id: clip.id, base: model.project };
			startSnap.reset(clipEnd(clip));
		} else {
			drag = { kind: 'move', id: clip.id, x: event.clientX, y: event.clientY, base: model.project, moved: false };
			startSnap.reset(clip.start);
			endSnap.reset(clipEnd(clip));
		}
	}

	function onmove(event: PointerEvent) {
		const clipEl = (event.target as HTMLElement).closest<HTMLElement>('[data-clip]');
		hover = { x: event.clientX, clip: clipEl?.dataset.clip };
		if (!drag) {
			cutAt = cutTime(event.clientX);
			return;
		}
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
			const length = clipLength(clip);
			// Either edge sticks to the playhead, or else snaps to other clips.
			const heldStart = sticky(startSnap, start);
			const heldEnd = sticky(endSnap, start + length);
			if (startSnap.stuck) start = heldStart;
			else if (endSnap.stuck) start = heldEnd - length;
			else {
				const snapped = snapTo(base, start, ids);
				if (snapped !== start) start = snapped;
				else start = snapTo(base, start + length, ids) - length;
			}
			const lanesMoved = Math.round(dy / LANE);
			const kind = base.tracks.find((t) => t.id === clip.trackId)?.kind;
			// Video tracks are drawn top to bottom from the highest, audio tracks from the first.
			const shift = kind === 'video' ? -lanesMoved : lanesMoved;
			model.preview(move(base, ids, start - clip.start, shift));
		} else if (drag.kind === 'trim') {
			const raw = timeAt(event.clientX);
			const held = sticky(startSnap, raw);
			const time = startSnap.stuck ? held : snapTo(base, raw, withLinked(base, [clip.id]));
			model.preview(drag.side === 'start' ? trimStart(base, clip.id, time) : trimEnd(base, clip.id, time));
		} else if (drag.kind === 'eq') {
			// A decibel for every 4 pixels; Shift for fine steps.
			const step = event.shiftKey ? 0.05 : 0.25;
			model.preview(setEq(base, [clip.id], { [drag.band]: Math.round((drag.value + (drag.y - event.clientY) * step) * 2) / 2 }));
		} else if (drag.kind === 'volume') {
			const level = gainToLevel(drag.volume) + (drag.y - event.clientY) / (LANE - 18);
			// Rounded to whole percents.
			model.preview(setVolume(base, [clip.id], Math.round(levelToGain(level) * 100) / 100));
		} else if (drag.kind === 'key') {
			const keys = clip.keys ?? [];
			const key = keys[drag.index]!;
			// Between its neighbours, inside the clip.
			const from = (keys[drag.index - 1]?.t ?? -0.05) + 0.05;
			const to = (keys[drag.index + 1]?.t ?? clipLength(clip) + 0.05) - 0.05;
			const t = Math.max(from, Math.min(to, key.t + (event.clientX - drag.x) / model.scale));
			model.preview({ ...base, clips: base.clips.map((c) => (c.id === clip.id ? { ...c, keys: keys.map((k) => (k === key ? { ...k, t } : k)) } : c)) });
			model.time = clip.start + t;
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

	const LABELS = { move: 'Move Clips', trim: 'Trim Clip', volume: 'Change Volume', point: 'Move Volume Point', key: 'Move Keyframe', eq: 'Change Equalizer' } as const;

	function onup() {
		if (drag && drag.kind !== 'scrub') model.commit(LABELS[drag.kind]);
		drag = undefined;
	}

	function ondblclick(event: MouseEvent) {
		// Pointer capture sends the event to the surface; the element under the pointer is what counts.
		const target = (document.elementFromPoint(event.clientX, event.clientY) ?? event.target) as HTMLElement;
		const id = target.closest<HTMLElement>('[data-clip]')?.dataset.clip;
		const clip = model.project.clips.find((c) => c.id === id);
		const band = target.closest<HTMLElement>('[data-eq]')?.dataset.eq as Band | undefined;
		if (clip && band) {
			model.apply(setEq(model.project, [clip.id], { [band]: 0 }), 'Reset Equalizer Band');
			return;
		}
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
		const plain = app.settings.get('audio.wheelZoom') && model.soundOnly && !event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX) && scroller!.scrollHeight <= scroller!.clientHeight;
		if (!event.ctrlKey && !event.metaKey && !plain) return;
		event.preventDefault();
		const t = timeAt(event.clientX);
		const offset = event.clientX - scroller!.getBoundingClientRect().left - header;
		model.scale = Math.min(800, Math.max(2, model.scale * wheelFactor(event)));
		queueMicrotask(() => scroller && (scroller.scrollLeft = t * model.scale - offset));
	}

	// Keeps the playhead in view while playing.
	$effect(() => {
		const x = model.time * model.scale;
		if (!scroller || !model.playing) return;
		const width = viewWidth - header;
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

	const captions = $derived(placeCaptions(model.project));
	const isSound = (clip: Clip) => model.project.tracks.find((t) => t.id === clip.trackId)?.kind === 'audio';
	const cutX = $derived(model.tool === 'cut' && hover && cutAt !== undefined ? cutAt * model.scale : undefined);

	/** Right-click on a clip cuts it there, with any tool. */
	function oncontextmenu(event: MouseEvent) {
		event.preventDefault();
		const target = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
		const id = target?.closest<HTMLElement>('[data-clip]')?.dataset.clip;
		const clip = model.project.clips.find((c) => c.id === id);
		if (clip) cutClip(clip, cutTime(event.clientX));
	}

	// ---- background bands ------------------------------------------------------------

	/** Alternating shades behind the tracks, a band wide enough to see at any zoom. */
	const BANDS_S = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
	const band = $derived((BANDS_S.find((b) => b * model.scale >= 240) ?? 3600) * model.scale);

	// ---- track headers -----------------------------------------------------------------

	function resizeHeader(event: PointerEvent) {
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const x = event.clientX;
		const from = header;
		const move = (e: PointerEvent) => (header = Math.round(Math.min(360, Math.max(72, from + e.clientX - x))));
		const up = () => {
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', up);
			globalThis.localStorage?.setItem(HEADER_KEY, String(header));
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', up);
	}

	const lastOfKind = (track: Track) => !canRemoveTrack(model.project, track);
</script>

<div
	class="timeline"
	class:cutting={model.tool === 'cut'}
	bind:this={scroller}
	bind:clientWidth={viewWidth}
	{@attach keepScroll}
	onscroll={() => (scrollLeft = scroller!.scrollLeft)}
	onwheel={onwheel}
	ondragover={ondragover}
	ondragleave={() => (dropAt = undefined)}
	ondrop={ondrop}
	role="application"
	aria-label="Timeline"
>
	<div class="content" style:width="{contentWidth + header}px" style:height="{RULER + lanes.length * LANE + 30}px">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="surface" style:left="{header}px" style:width="{contentWidth}px" onpointerdown={ondown} onpointermove={onmove} onpointerup={onup} onpointercancel={onup} ondblclick={ondblclick} {oncontextmenu} onpointerleave={() => ((hover = undefined), (cutAt = undefined))}>
			<div class="ruler">
				{#each ticks as t (t)}
					<span class="tick" style:left="{t * model.scale}px">{label(t)}</span>
				{/each}
			</div>
			<div class="bands" style:top="{RULER}px" style:height="{lanes.length * LANE}px" style:--band="{band}px"></div>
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
					{#if asset && (sound ? asset.hasAudio || asset.kind === 'audio' : asset.kind === 'video')}
						<ClipVisual {clip} path={asset.path} {sound} scale={model.scale} {scrollLeft} viewWidth={viewWidth - header} height={LANE - 8} />
					{/if}
					<span class="name">{clip.text ? 'T · ' : ''}{clipName(model.project, clip)}{#if clip.speed !== 1}<b>{clip.speed}×</b>{/if}</span>
					<!-- Trim handles under the volume line, so points at the ends can still be dragged. -->
					<span class="edge start"></span>
					<span class="edge end"></span>
					{#if !sound}
						{#if clip.enter}<span class="coming" style:width="{Math.min(clipLength(clip), clip.enter.seconds) * model.scale}px"></span>{/if}
						{#if clip.leave}<span class="coming going" style:width="{Math.min(clipLength(clip), clip.leave.seconds) * model.scale}px"></span>{/if}
						{#each clip.keys ?? [] as k, index (index)}
							<span class="key" data-key={index} style:left="{Math.min(Math.max(k.t * model.scale, 5), clipLength(clip) * model.scale - 5)}px" title="Keyframe at {formatTime(clip.start + k.t, model.project.fps)}. Drag to move it."></span>
						{/each}
					{/if}
					{#if sound}
						<svg class="volume" width={clipLength(clip) * model.scale} height={LANE - 18} aria-hidden="true">
							<path d={envelopePath(clip)} class="hit" data-line="" />
							<path d={envelopePath(clip)} class="line" />
							{#each clip.envelope as point, index (index)}
								<circle data-point={index} cx={Math.min(Math.max(point.t * model.scale, 4), clipLength(clip) * model.scale - 4)} cy={yOfGain(point.gain * clip.volume)} r="4" />
							{/each}
						</svg>
						<span class="level">{Math.round(clip.volume * 100)}%</span>
						{#if clipLength(clip) * model.scale > 120}
							{@const eq = eqOf(clip)}
							<span class="eq">
								{#each BANDS as b (b.key)}
									<span
										class="band"
										class:changed={eq[b.key] !== 0}
										data-eq={b.key}
										style:--c={b.color}
										title="{b.label}: {eq[b.key] > 0 ? '+' : ''}{eq[b.key]} dB. Drag up or down to change, Shift for fine steps, double-click to reset."
										>{b.short}{#if eq[b.key] !== 0}<small>{eq[b.key] > 0 ? '+' : ''}{eq[b.key]}</small>{/if}</span
									>
								{/each}
							</span>
						{/if}
					{/if}
				</div>
			{/each}
			{#each captions as c, i (`${c.caption.id}:${i}`)}
				{#if c.end * model.scale > scrollLeft - 100 && c.start * model.scale < scrollLeft + viewWidth}
					<button
						type="button"
						class="caption"
						class:off={model.project.captions?.off}
						class:now={model.time >= c.start && model.time < c.end}
						style:left="{c.start * model.scale}px"
						style:width="{Math.max(3, (c.end - c.start) * model.scale - 1)}px"
						style:top="{RULER + lanes.length * LANE + 5}px"
						title={c.caption.text}
						onpointerdown={(e) => e.stopPropagation()}
						onclick={() => ((model.playing = false), (model.time = c.start + 0.001))}>{c.caption.text}</button
					>
				{/if}
			{/each}
			{#if cutX !== undefined}
				<div class="cut-line" class:stuck={cutStuck} style:left="{cutX}px"></div>
			{/if}
			{#if dropAt !== undefined}
				<div class="drop-line" style:left="{dropAt * model.scale}px"></div>
			{/if}
			<div class="playhead" style:left="{model.time * model.scale}px"></div>
		</div>
		<div class="headers" style:width="{header}px">
			<div class="corner"></div>
			{#each lanes as track (track.id)}
				<div class="header" class:off={track.off}>
					<span class="track-name">{track.name}</span>
					<button
						type="button"
						class="toggle remove"
						title={lastOfKind(track) ? `The last ${track.kind} track stays` : `Delete ${track.name} and its clips`}
						disabled={lastOfKind(track)}
						onclick={() => model.apply(removeTrack(model.project, track.id), 'Delete Track')}
					>
						<Trash2 size={13} />
					</button>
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
				{#if !model.soundOnly}<button type="button" title="Add Video Track" onclick={() => model.apply(addTrack(model.project, 'video'), 'Add Track')}><Plus size={12} /> Video</button>{/if}
				<button type="button" title="Add Audio Track" onclick={() => model.apply(addTrack(model.project, 'audio'), 'Add Track')}><Plus size={12} /> Audio</button>
			</div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="resize" title="Drag to resize the track names" onpointerdown={resizeHeader}></div>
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
		gap: 2px;
		height: 56px;
		padding: 0 6px 0 10px;
		border-bottom: var(--cc-border-width) solid var(--cc-border);
		color: var(--cc-fg-muted);
		box-sizing: border-box;
	}

	.header.off .track-name {
		opacity: 0.5;
	}

	.track-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.remove {
		opacity: 0;
	}

	.header:hover .remove:not(:disabled),
	.remove:focus-visible {
		opacity: 1;
	}

	.remove:disabled {
		cursor: default;
	}

	.resize {
		position: absolute;
		top: 0;
		right: -3px;
		bottom: 0;
		width: 6px;
		cursor: col-resize;
		z-index: 4;
	}

	.resize:hover {
		background: color-mix(in srgb, var(--cc-accent) 50%, transparent);
	}

	.caption {
		position: absolute;
		height: 20px;
		padding: 0 5px;
		overflow: hidden;
		border: none;
		border-radius: 3px;
		background: color-mix(in srgb, var(--cc-accent) 28%, var(--cc-bg-elevated));
		color: var(--cc-fg);
		font-size: 10px;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.caption.now {
		box-shadow: inset 0 0 0 1px var(--cc-accent);
	}

	.caption.off {
		opacity: 0.4;
	}

	.bands {
		position: absolute;
		left: 0;
		right: 0;
		pointer-events: none;
		background: repeating-linear-gradient(90deg, transparent 0 var(--band), color-mix(in srgb, var(--cc-fg) 5%, transparent) var(--band) calc(var(--band) * 2));
	}

	.eq {
		position: absolute;
		left: 6px;
		bottom: 3px;
		display: flex;
		gap: 3px;
		z-index: 1;
	}

	.band {
		display: inline-flex;
		align-items: baseline;
		gap: 2px;
		padding: 0 4px;
		border-radius: 3px;
		border: 1px solid var(--c);
		background: color-mix(in srgb, var(--c) 25%, rgb(0 0 0 / 55%));
		color: #fff;
		font-size: 10px;
		font-weight: 600;
		line-height: 13px;
		cursor: ns-resize;
	}

	.band small {
		font-size: 9px;
		font-weight: 400;
	}

	.band.changed {
		background: color-mix(in srgb, var(--c) 60%, rgb(0 0 0 / 40%));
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
		text-shadow: 0 1px 2px rgb(0 0 0 / 70%);
		z-index: 1;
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

	.key {
		position: absolute;
		bottom: 4px;
		width: 8px;
		height: 8px;
		margin-left: -4px;
		transform: rotate(45deg);
		border: 1px solid #000;
		background: #f2d35b;
		cursor: ew-resize;
	}

	.coming {
		position: absolute;
		inset: 0 auto 0 0;
		background: rgb(255 255 255 / 25%);
		clip-path: polygon(0 0, 100% 0, 0 100%);
		pointer-events: none;
	}

	.going {
		inset: 0 0 0 auto;
		clip-path: polygon(0 0, 100% 0, 100% 100%);
	}

	.cutting .key {
		pointer-events: none;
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
		top: 24px;
		border-left: 1px dashed var(--cc-fg);
		z-index: 3;
	}

	/* Held at the playhead. */
	.cut-line.stuck {
		border-left: 2px solid #ffd43b;
	}

	.drop-line {
		border-left: 2px solid var(--cc-accent);
	}
</style>

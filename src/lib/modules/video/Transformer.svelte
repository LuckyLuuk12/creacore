<script lang="ts">
	import { type Crop, type Placement, type Size, type Transform, withCrop, withScale } from './layout';
	import { setTransform, type Clip, type Project } from './timeline';
	import type { VideoModel } from './video-model.svelte';

	/**
	 * Handles over the selected picture in the preview: drag inside to move
	 * it, a corner to scale it, the round knob to turn it, an edge to crop
	 * it. Moving snaps to the frame's centre and edges (Alt turns snapping
	 * off); turning snaps to 15° steps with Shift. Each drag is one undo step.
	 */
	interface Props {
		model: VideoModel;
		clip: Clip;
		placement: Placement;
		base: Size;
		transform: Transform;
		frame: Size;
		toFrame: (clientX: number, clientY: number) => { x: number; y: number };
	}
	let { model, clip, placement: p, base, transform: t, frame, toFrame }: Props = $props();

	type Edge = 'left' | 'right' | 'top' | 'bottom';
	type Kind = 'move' | 'scale' | 'rotate' | Edge;
	const LABELS: Record<Kind, string> = { move: 'Move Picture', scale: 'Scale Picture', rotate: 'Turn Picture', left: 'Crop Picture', right: 'Crop Picture', top: 'Crop Picture', bottom: 'Crop Picture' };

	let drag: { kind: Kind; start: { x: number; y: number }; t0: Transform; p0: Placement; project: Project; id: string } | undefined;

	const pct = (n: number, of: number) => `${(n / of) * 100}%`;

	export function startMove(event: PointerEvent) {
		begin('move', event);
	}

	function begin(kind: Kind, event: PointerEvent) {
		event.stopPropagation();
		event.preventDefault();
		if (event.button !== 0) return;
		drag = { kind, start: toFrame(event.clientX, event.clientY), t0: t, p0: p, project: model.project, id: clip.id };
		window.addEventListener('pointermove', onmove);
		window.addEventListener('pointerup', onup, { once: true });
		window.addEventListener('pointercancel', onup, { once: true });
	}

	/** Frame pixels per screen pixel, for snapping distances. */
	function framePerScreen(): number {
		const a = toFrame(0, 0);
		const b = toFrame(100, 0);
		return (b.x - a.x) / 100;
	}

	const turn = (x: number, y: number, degrees: number) => {
		const a = (degrees * Math.PI) / 180;
		return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
	};

	function onmove(event: PointerEvent) {
		if (!drag) return;
		const { kind, start, t0, p0 } = drag;
		const at = toFrame(event.clientX, event.clientY);
		let next: Transform = t0;
		if (kind === 'move') {
			let dx = at.x - start.x;
			let dy = at.y - start.y;
			if (!event.altKey) {
				const tolerance = 8 * framePerScreen();
				const upright = t0.rotation % 360 === 0;
				const snap = (value: number, targets: number[]) => {
					for (const target of targets) if (Math.abs(value - target) < tolerance) return target - value;
					return 0;
				};
				const cx = p0.cx + dx;
				const cy = p0.cy + dy;
				const hw = upright ? p0.cropWidth / 2 : 0;
				const hh = upright ? p0.cropHeight / 2 : 0;
				dx += snap(cx, [frame.width / 2]) || (upright ? snap(cx - hw, [0, frame.width]) || snap(cx + hw, [0, frame.width]) : 0);
				dy += snap(cy, [frame.height / 2]) || (upright ? snap(cy - hh, [0, frame.height]) || snap(cy + hh, [0, frame.height]) : 0);
			}
			next = { ...t0, x: t0.x + dx, y: t0.y + dy };
		} else if (kind === 'scale') {
			const d0 = Math.hypot(start.x - p0.cx, start.y - p0.cy);
			const d1 = Math.hypot(at.x - p0.cx, at.y - p0.cy);
			if (d0 > 0) next = withScale(frame, base, t0, (t0.scale * d1) / d0);
		} else if (kind === 'rotate') {
			const a0 = Math.atan2(start.y - p0.cy, start.x - p0.cx);
			const a1 = Math.atan2(at.y - p0.cy, at.x - p0.cx);
			let rotation = t0.rotation + ((a1 - a0) * 180) / Math.PI;
			if (event.shiftKey) rotation = Math.round(rotation / 15) * 15;
			else {
				const nearest = Math.round(rotation / 90) * 90;
				if (Math.abs(rotation - nearest) < 3) rotation = nearest;
			}
			rotation = Math.round(rotation * 10) / 10;
			// Kept between -180 and 180.
			next = { ...t0, rotation: ((((rotation + 180) % 360) + 360) % 360) - 180 };
		} else {
			// The pointer in the picture's own upright frame, around the visible part's centre.
			const local = turn(at.x - p0.cx, at.y - p0.cy, -t0.rotation);
			// Flips mirror what is seen: the left handle then crops the picture's right side.
			const lx = t0.flipH ? -local.x : local.x;
			const ly = t0.flipV ? -local.y : local.y;
			const ux = p0.cx + lx;
			const uy = p0.cy + ly;
			let side: Edge = kind;
			if (t0.flipH && (kind === 'left' || kind === 'right')) side = kind === 'left' ? 'right' : 'left';
			if (t0.flipV && (kind === 'top' || kind === 'bottom')) side = kind === 'top' ? 'bottom' : 'top';
			const crop: Crop = { ...t0.crop };
			if (side === 'left') crop.left = (ux - p0.left) / p0.width;
			if (side === 'right') crop.right = (p0.left + p0.width - ux) / p0.width;
			if (side === 'top') crop.top = (uy - p0.top) / p0.height;
			if (side === 'bottom') crop.bottom = (p0.top + p0.height - uy) / p0.height;
			next = withCrop(frame, base, t0, crop);
		}
		model.preview(setTransform(drag.project, [drag.id], () => next, model.time));
	}

	function onup() {
		window.removeEventListener('pointermove', onmove);
		if (drag) model.commit(LABELS[drag.kind]);
		drag = undefined;
	}

	const CORNERS = [
		{ x: 0, y: 0, cursor: 'nwse-resize' },
		{ x: 1, y: 0, cursor: 'nesw-resize' },
		{ x: 1, y: 1, cursor: 'nwse-resize' },
		{ x: 0, y: 1, cursor: 'nesw-resize' }
	];
	const EDGES: { edge: Edge; x: number; y: number; cursor: string }[] = [
		{ edge: 'left', x: 0, y: 0.5, cursor: 'ew-resize' },
		{ edge: 'right', x: 1, y: 0.5, cursor: 'ew-resize' },
		{ edge: 'top', x: 0.5, y: 0, cursor: 'ns-resize' },
		{ edge: 'bottom', x: 0.5, y: 1, cursor: 'ns-resize' }
	];
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="box"
	style:left={pct(p.cx - p.cropWidth / 2, frame.width)}
	style:top={pct(p.cy - p.cropHeight / 2, frame.height)}
	style:width={pct(p.cropWidth, frame.width)}
	style:height={pct(p.cropHeight, frame.height)}
	style:transform="rotate({t.rotation}deg)"
	onpointerdown={(e) => begin('move', e)}
>
	<div class="knob-line"></div>
	<div class="knob" title="Drag to turn (Shift: 15° steps)" onpointerdown={(e) => begin('rotate', e)}></div>
	{#each EDGES as e (e.edge)}
		<div class="edge {e.edge}" style:left="{e.x * 100}%" style:top="{e.y * 100}%" style:cursor={e.cursor} title="Drag to crop" onpointerdown={(ev) => begin(e.edge, ev)}></div>
	{/each}
	{#each CORNERS as c, i (i)}
		<div class="corner" style:left="{c.x * 100}%" style:top="{c.y * 100}%" style:cursor={c.cursor} title="Drag to scale" onpointerdown={(e) => begin('scale', e)}></div>
	{/each}
</div>

<style>
	.box {
		position: absolute;
		z-index: 200000;
		box-sizing: border-box;
		outline: 1px solid var(--cc-accent);
		box-shadow: 0 0 0 1px rgb(0 0 0 / 0.5);
		cursor: move;
		touch-action: none;
	}

	.corner,
	.edge,
	.knob {
		position: absolute;
		box-sizing: border-box;
		transform: translate(-50%, -50%);
		background: #fff;
		border: 1px solid var(--cc-accent);
		box-shadow: 0 0 0 1px rgb(0 0 0 / 0.35);
	}

	.corner {
		width: 10px;
		height: 10px;
		border-radius: 2px;
	}

	.edge {
		border-radius: 2px;
		background: var(--cc-accent);
		border-color: #fff;
	}

	.edge.left,
	.edge.right {
		width: 6px;
		height: 18px;
	}

	.edge.top,
	.edge.bottom {
		width: 18px;
		height: 6px;
	}

	.knob {
		left: 50%;
		top: -26px;
		width: 12px;
		height: 12px;
		border-radius: 50%;
		cursor: grab;
	}

	.knob-line {
		position: absolute;
		left: 50%;
		top: -20px;
		width: 1px;
		height: 20px;
		background: var(--cc-accent);
		pointer-events: none;
	}
</style>

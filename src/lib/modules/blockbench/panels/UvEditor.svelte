<script lang="ts">
	import { FACES, type Cube, type FaceName, type Uv } from '../format/types';
	import type { BlockModel } from '../model.svelte';

	/**
	 * The selected cube's faces on their texture. Drag a face to move its UV
	 * (box UV moves every face together), drag its corner to resize it.
	 */
	let { model, texture: textureId }: { model: BlockModel; texture?: string } = $props();

	const cube = $derived(model.selected.length === 1 && model.selected[0]!.kind === 'cube' ? (model.selected[0] as Cube) : undefined);
	const data = $derived(model.data);
	/** The texture of the face being edited, else the one picked in the texture list. */
	const texture = $derived.by(() => {
		const id = cube?.faces[model.face]?.texture ?? textureId;
		return data?.textures.find((t) => t.uuid === id) ?? data?.textures[0];
	});
	const uw = $derived(texture?.uvWidth || data?.resolution.width || 16);
	const uh = $derived(texture?.uvHeight || data?.resolution.height || 16);

	let width = $state(220);
	const scale = $derived(width / uw);
	const height = $derived(uh * scale);

	const rects = $derived.by(() => {
		if (!cube) return [];
		return FACES.flatMap((f) => {
			const face = cube.faces[f];
			if (!face || face.disabled || (texture && face.texture && face.texture !== texture.uuid)) return [];
			const [u1, v1, u2, v2] = face.uv;
			return [{ face: f, x: Math.min(u1, u2), y: Math.min(v1, v2), w: Math.abs(u2 - u1), h: Math.abs(v2 - v1) }];
		});
	});

	let drag: { face: FaceName; mode: 'move' | 'size'; x: number; y: number; uv: Uv; offset: [number, number] } | undefined;

	function start(event: PointerEvent, face: FaceName, mode: 'move' | 'size') {
		if (!cube) return;
		event.stopPropagation();
		event.preventDefault();
		(event.currentTarget as Element).setPointerCapture(event.pointerId);
		model.face = face;
		drag = { face, mode, x: event.clientX, y: event.clientY, uv: [...cube.faces[face]!.uv] as Uv, offset: [...cube.uvOffset] };
	}

	function move(event: PointerEvent) {
		if (!drag || !cube) return;
		// Whole texture pixels in UV units.
		const step = uw / (texture?.width || uw);
		const snap = (n: number) => (event.altKey ? n : Math.round(n / step) * step);
		const du = snap((event.clientX - drag.x) / scale);
		const dv = snap((event.clientY - drag.y) / scale);
		const d = drag;
		model.updateItems(
			[cube.uuid],
			'',
			(x) => {
				if (x.kind !== 'cube') return;
				if (x.boxUv) x.uvOffset = [d.offset[0] + du, d.offset[1] + dv];
				else if (d.mode === 'move') x.faces[d.face]!.uv = [d.uv[0] + du, d.uv[1] + dv, d.uv[2] + du, d.uv[3] + dv];
				else x.faces[d.face]!.uv = [d.uv[0], d.uv[1], d.uv[2] + du, d.uv[3] + dv];
			},
			true
		);
	}

	function end() {
		if (!drag) return;
		model.commit(drag.mode === 'size' ? 'Resize UV' : 'Move UV');
		drag = undefined;
	}

	const LABELS: Record<FaceName, string> = { north: 'N', east: 'E', south: 'S', west: 'W', up: 'U', down: 'D' };
</script>

{#if cube}
	<section class="uv" aria-label="UV editor">
		<header><span class="title">UV</span><span class="hint">{texture ? (texture.key ? `#${texture.key}` : texture.name) : 'No texture'}</span></header>
		<div class="area" bind:clientWidth={width}>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="sheet" style:height="{height}px" onpointermove={move} onpointerup={end} onpointercancel={end}>
				{#if texture?.source}<img src={texture.source} alt="" draggable="false" />{/if}
				{#each rects as r (r.face)}
					<div
						class="rect"
						class:active={r.face === model.face}
						style:left="{r.x * scale}px"
						style:top="{r.y * scale}px"
						style:width="{Math.max(r.w * scale, 2)}px"
						style:height="{Math.max(r.h * scale, 2)}px"
						role="button"
						tabindex="-1"
						aria-label="{r.face} face"
						onpointerdown={(e) => start(e, r.face, 'move')}
					>
						<span>{LABELS[r.face]}</span>
						{#if !cube.boxUv && r.face === model.face}
							<span class="handle" role="presentation" onpointerdown={(e) => start(e, r.face, 'size')}></span>
						{/if}
					</div>
				{/each}
			</div>
		</div>
		<p class="tip">Drag a face to move it{cube.boxUv ? ' (box UV moves all faces)' : ', its corner to resize it'}. Hold Alt for finer steps.</p>
	</section>
{/if}

<style>
	.uv {
		border-top: 1px solid var(--cc-border);
		flex: none;
	}
	header {
		display: flex;
		gap: 8px;
		align-items: baseline;
		padding: 5px 10px;
	}
	.title {
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.hint {
		overflow: hidden;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.area {
		margin: 0 10px;
	}
	.sheet {
		position: relative;
		width: 100%;
		max-height: 340px;
		overflow: hidden;
		background: repeating-conic-gradient(#8883 0 25%, transparent 0 50%) 0 0 / 12px 12px;
		border: 1px solid var(--cc-border);
		touch-action: none;
	}
	img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		image-rendering: pixelated;
		pointer-events: none;
	}
	.rect {
		position: absolute;
		box-sizing: border-box;
		border: 1px solid #ffffffb0;
		background: #3e90ff22;
		cursor: move;
	}
	.rect span:first-child {
		position: absolute;
		left: 2px;
		top: 0;
		color: #fff;
		font-size: 9px;
		font-weight: 700;
		text-shadow: 0 0 2px #000;
		pointer-events: none;
	}
	.rect.active {
		border: 2px solid var(--cc-accent);
		background: #3e90ff44;
		z-index: 1;
	}
	.handle {
		position: absolute;
		right: -5px;
		bottom: -5px;
		width: 9px;
		height: 9px;
		background: var(--cc-accent);
		border: 1px solid #fff;
		cursor: nwse-resize;
	}
	.tip {
		margin: 4px 10px 8px;
		color: var(--cc-fg-muted);
		font-size: var(--cc-font-size-xs);
	}
</style>

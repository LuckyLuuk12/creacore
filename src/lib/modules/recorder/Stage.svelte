<script lang="ts">
	import type { Recorder } from './recorder.svelte';
	import { itemAt, resized, snapped, type Box, type Corner } from './scenes';

	/** The picture as it will be recorded. Sources can be dragged and resized in it. */
	let { recorder, visible, snap }: { recorder: Recorder; visible: boolean; snap: boolean } = $props();
	const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];

	let room = $state({ width: 0, height: 0 });
	let canvas: HTMLCanvasElement;
	// The canvas has its size from the settings, which are read when they change.
	const frame = $derived.by(() => (void recorder.state, void size, recorder.frame));
	let size = $state('');
	const width = $derived(Math.max(0, Math.floor(Math.min(room.width, room.height * frame))));
	const height = $derived(Math.floor(width / frame));

	$effect(() => {
		if (!visible) return;
		let next = 0;
		const ctx = canvas.getContext('2d', { alpha: false })!;
		const draw = () => {
			next = requestAnimationFrame(draw);
			recorder.resize();
			const now = `${recorder.canvas.width}x${recorder.canvas.height}`;
			if (now !== size) size = now;
			// While recording, it is drawn at the pace of the recording.
			if (recorder.state !== 'recording') recorder.draw();
			const w = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
			const h = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
			if (canvas.width !== w || canvas.height !== h) {
				canvas.width = w;
				canvas.height = h;
			}
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(recorder.canvas, 0, 0, w, h);
		};
		draw();
		return () => cancelAnimationFrame(next);
	});

	const chosen = $derived(recorder.selected ? recorder.item(recorder.selected) : undefined);
	const at = (e: PointerEvent) => {
		const r = canvas.getBoundingClientRect();
		return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
	};

	function follow(event: PointerEvent, move: (e: PointerEvent) => void) {
		const target = event.currentTarget as HTMLElement;
		target.setPointerCapture(event.pointerId);
		const end = () => {
			target.removeEventListener('pointermove', move);
			target.removeEventListener('pointerup', end);
			target.removeEventListener('pointercancel', end);
			recorder.save();
		};
		target.addEventListener('pointermove', move);
		target.addEventListener('pointerup', end);
		target.addEventListener('pointercancel', end);
	}

	function grab(event: PointerEvent) {
		if (event.button !== 0) return;
		const from = at(event);
		const item = itemAt(recorder.scene.items, from.x, from.y);
		recorder.selected = item?.source;
		if (!item?.box) return;
		const box = { ...item.box };
		const others = recorder.scene.items.filter((i) => i !== item && i.visible && i.box).map((i) => i.box!);
		follow(event, (e) => {
			const to = at(e);
			const next = { ...box, x: box.x + to.x - from.x, y: box.y + to.y - from.y };
			item.box = snap && !e.altKey ? snapped(next, others, 8 / width, 8 / height) : next;
		});
	}

	function pull(event: PointerEvent, corner: Corner) {
		event.stopPropagation();
		const item = chosen;
		if (!item?.box) return;
		const box = { ...item.box };
		follow(event, (e) => {
			const to = at(e);
			item.box = resized(box, corner, to.x, to.y, e.shiftKey);
		});
	}

	function key(event: KeyboardEvent) {
		const id = recorder.selected;
		const box = chosen?.box;
		if (!id || !box || chosen.locked) return;
		const step = event.shiftKey ? 10 : 1;
		const by: Record<string, Partial<Box>> = {
			ArrowLeft: { x: box.x - step / width },
			ArrowRight: { x: box.x + step / width },
			ArrowUp: { y: box.y - step / height },
			ArrowDown: { y: box.y + step / height }
		};
		if (by[event.key]) recorder.changeItem(id, { box: { ...box, ...by[event.key] } });
		else if (event.key === 'Delete') recorder.remove(id);
		else return;
		event.preventDefault();
	}
</script>

<div class="room" bind:clientWidth={room.width} bind:clientHeight={room.height}>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div class="stage" role="group" aria-label="Preview. The arrow keys move the chosen source." tabindex="0" style:width="{width}px" style:height="{height}px" onpointerdown={grab} onkeydown={key}>
		<canvas bind:this={canvas}></canvas>
		{#each recorder.scene.items as i (i.source)}
			{@const s = recorder.source(i.source)}
			{#if s && i.visible && !recorder.isOn(s)}
				{@const b = i.box ?? { x: 0, y: 0, w: 1, h: 1 }}
				<div class="off" style:left="{b.x * 100}%" style:top="{b.y * 100}%" style:width="{b.w * 100}%" style:height="{b.h * 100}%">
					<button type="button" disabled={!!recorder.connecting} onpointerdown={(e) => e.stopPropagation()} onclick={() => void recorder.connect(s)}>{s.kind === 'screen' ? 'Choose' : 'Turn On'} {s.name}</button>
				</div>
			{/if}
		{/each}
		{#if chosen?.box && chosen.visible}
			{@const b = chosen.box}
			<div class="box" class:locked={chosen.locked} style:left="{b.x * 100}%" style:top="{b.y * 100}%" style:width="{b.w * 100}%" style:height="{b.h * 100}%">
				{#if !chosen.locked}
					{#each CORNERS as corner (corner)}
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<span class="corner {corner}" title="Drag to resize. Shift: any shape." onpointerdown={(e) => pull(e, corner)}></span>
					{/each}
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.room {
		display: grid;
		flex: 1;
		place-items: center;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
	}
	.stage {
		position: relative;
		touch-action: none;
		outline: none;
		box-shadow: 0 0 0 1px var(--cc-border);
	}
	.stage:focus-visible {
		box-shadow: 0 0 0 2px var(--cc-accent);
	}
	canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
	.off {
		position: absolute;
		display: grid;
		place-items: center;
		overflow: hidden;
		border: 1px dashed #777;
		box-sizing: border-box;
		background: rgb(128 128 128 / 12%);
	}
	.off button {
		max-width: 94%;
		padding: var(--cc-space-2) var(--cc-space-3);
		overflow: hidden;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		font: inherit;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}
	.box {
		position: absolute;
		border: 2px solid var(--cc-accent);
		box-sizing: border-box;
		pointer-events: none;
	}
	.locked {
		border-style: dashed;
	}
	.corner {
		position: absolute;
		width: 12px;
		height: 12px;
		border: 2px solid var(--cc-accent);
		box-sizing: border-box;
		background: #fff;
		pointer-events: auto;
		touch-action: none;
	}
	.nw,
	.ne {
		top: -7px;
	}
	.sw,
	.se {
		bottom: -7px;
	}
	.nw,
	.sw {
		left: -7px;
	}
	.ne,
	.se {
		right: -7px;
	}
	.nw,
	.se {
		cursor: nwse-resize;
	}
	.ne,
	.sw {
		cursor: nesw-resize;
	}
</style>

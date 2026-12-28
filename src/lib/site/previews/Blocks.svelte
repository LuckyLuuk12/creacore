<script lang="ts">
	/** Boxes in 3D that can be turned, drawn with CSS. */
	let { boxes }: { boxes: { x: number; y: number; z: number; w: number; h: number; d: number; color: string }[] } = $props();
	let turn = $state(-35);
	let tilt = $state(-22);
	let last: { x: number; y: number } | undefined;
	const shade = (color: string, by: number) => `color-mix(in srgb, ${color} ${by}%, #000)`;
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="space grab"
	onpointerdown={(e) => {
		e.currentTarget.setPointerCapture(e.pointerId);
		last = { x: e.clientX, y: e.clientY };
	}}
	onpointermove={(e) => {
		if (!last) return;
		turn += (e.clientX - last.x) * 0.6;
		tilt = Math.max(-85, Math.min(30, tilt - (e.clientY - last.y) * 0.4));
		last = { x: e.clientX, y: e.clientY };
	}}
	onpointerup={() => (last = undefined)}
	onpointercancel={() => (last = undefined)}
>
	<div class="world" style="transform: rotateX({tilt}deg) rotateY({turn}deg)">
		{#each boxes as b, i (i)}
			<div class="cube" style="transform: translate3d({b.x}px, {b.y}px, {b.z}px)">
				<i style="width: {b.w}px; height: {b.h}px; background: {shade(b.color, 90)}; transform: translate(-50%, -50%) translateZ({b.d / 2}px)"></i>
				<i style="width: {b.w}px; height: {b.h}px; background: {shade(b.color, 70)}; transform: translate(-50%, -50%) rotateY(180deg) translateZ({b.d / 2}px)"></i>
				<i style="width: {b.d}px; height: {b.h}px; background: {shade(b.color, 78)}; transform: translate(-50%, -50%) rotateY(90deg) translateZ({b.w / 2}px)"></i>
				<i style="width: {b.d}px; height: {b.h}px; background: {shade(b.color, 78)}; transform: translate(-50%, -50%) rotateY(-90deg) translateZ({b.w / 2}px)"></i>
				<i style="width: {b.w}px; height: {b.d}px; background: {b.color}; transform: translate(-50%, -50%) rotateX(90deg) translateZ({b.h / 2}px)"></i>
				<i style="width: {b.w}px; height: {b.d}px; background: {shade(b.color, 50)}; transform: translate(-50%, -50%) rotateX(-90deg) translateZ({b.h / 2}px)"></i>
			</div>
		{/each}
	</div>
</div>

<style>
	.space {
		flex: 1;
		display: grid;
		place-items: center;
		min-height: 280px;
		overflow: hidden;
		perspective: 700px;
		background: radial-gradient(circle at 50% 40%, #2e3340, #17181c);
	}
	.world,
	.cube {
		transform-style: preserve-3d;
	}
	.world {
		width: 0;
		height: 0;
	}
	.cube {
		position: absolute;
	}
	i {
		position: absolute;
		backface-visibility: hidden;
	}
</style>

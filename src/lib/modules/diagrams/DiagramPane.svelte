<script lang="ts">
	import DOMPurify from 'dompurify';
	import { untrack } from 'svelte';

	/** A drawing to look at: scroll moves, Ctrl and scroll (or two fingers) zooms, drag moves. */
	interface Props {
		svg: string;
		zoom?: number;
		/** Behind the drawing; empty for that of the editor. */
		background?: string;
		label: string;
	}
	let { svg, zoom = $bindable(1), background = '', label }: Props = $props();

	let stage = $state<HTMLDivElement>();
	let holder = $state<HTMLDivElement>();
	let width = $state(0);
	let height = $state(0);
	let size = $state.raw({ width: 100, height: 100 });
	let at = $state.raw({ x: 0, y: 0 });
	/** Until the user moves it, the whole drawing stays in view. */
	let own = false;

	$effect(() => {
		if (!holder) return;
		const shadow = holder.shadowRoot ?? holder.attachShadow({ mode: 'open' });
		const clean = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ['foreignObject'], RETURN_DOM_FRAGMENT: true });
		const el = clean?.querySelector('svg');
		shadow.replaceChildren(...(el ? [el] : []));
		if (!el) return;
		const box = el.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
		size = box && box[2]! > 0 && box[3]! > 0 ? { width: box[2]!, height: box[3]! } : { width: parseFloat(el.getAttribute('width') ?? '') || 100, height: parseFloat(el.getAttribute('height') ?? '') || 100 };
		el.setAttribute('width', '100%');
		el.setAttribute('height', '100%');
		el.style.cssText += ';display:block;max-width:none';
	});
	export function fit() {
		own = false;
		if (!width || !height) return;
		zoom = Math.min((width - 32) / size.width, (height - 32) / size.height, 2);
		at = { x: (width - size.width * zoom) / 2, y: (height - size.height * zoom) / 2 };
	}
	export function zoomBy(factor: number, x = width / 2, y = height / 2) {
		const next = Math.min(20, Math.max(0.05, zoom * factor));
		at = { x: x - ((x - at.x) / zoom) * next, y: y - ((y - at.y) / zoom) * next };
		zoom = next;
		own = true;
	}
	$effect(() => {
		void size;
		void width;
		void height;
		untrack(() => own || fit());
	});

	function wheel(event: WheelEvent) {
		event.preventDefault();
		const unit = event.deltaMode === 1 ? 30 : 1;
		const box = stage!.getBoundingClientRect();
		if (event.ctrlKey || event.metaKey) return zoomBy(Math.exp(-event.deltaY * unit * 0.0025), event.clientX - box.left, event.clientY - box.top);
		own = true;
		at = event.shiftKey && !event.deltaX ? { ...at, x: at.x - event.deltaY * unit } : { x: at.x - event.deltaX * unit, y: at.y - event.deltaY * unit };
	}
	const fingers = new Map<number, { x: number; y: number }>();
	function down(event: PointerEvent) {
		stage!.setPointerCapture(event.pointerId);
		fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
	}
	function move(event: PointerEvent) {
		const before = fingers.get(event.pointerId);
		if (!before) return;
		const now = { x: event.clientX, y: event.clientY };
		const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
		const share = other ? 0.5 : 1;
		fingers.set(event.pointerId, now);
		own = true;
		at = { x: at.x + (now.x - before.x) * share, y: at.y + (now.y - before.y) * share };
		if (!other) return;
		const box = stage!.getBoundingClientRect();
		zoomBy(Math.hypot(now.x - other.x, now.y - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y)), (now.x + other.x) / 2 - box.left, (now.y + other.y) / 2 - box.top);
	}
	const up = (event: PointerEvent) => fingers.delete(event.pointerId);
	function key(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === '+' || event.key === '=') zoomBy(1.2);
		else if (event.key === '-') zoomBy(1 / 1.2);
		else if (event.key === '0') fit();
		else return;
		event.preventDefault();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="stage" role="img" aria-label={label} tabindex="0" bind:this={stage} bind:clientWidth={width} bind:clientHeight={height} style:background onwheel={wheel} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} ondblclick={fit} onkeydown={key}>
	<div class="holder" bind:this={holder} style:left="{at.x}px" style:top="{at.y}px" style:width="{size.width * zoom}px" style:height="{size.height * zoom}px"></div>
</div>

<style>
	.stage {
		position: relative;
		height: 100%;
		overflow: hidden;
		outline: none;
		cursor: grab;
		touch-action: none;
	}
	.stage:active {
		cursor: grabbing;
	}
	.holder {
		position: absolute;
	}
</style>

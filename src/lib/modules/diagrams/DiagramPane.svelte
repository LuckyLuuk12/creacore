<script lang="ts">
	import DOMPurify from 'dompurify';
	import { untrack, type Snippet } from 'svelte';
	import type { Point } from '#lib/modules/vector/path.ts';

	/** A drawing to look at: scroll moves, Ctrl and scroll (or two fingers) zooms, drag moves. */
	interface Props {
		svg: string;
		zoom?: number;
		/** Behind the drawing; empty for that of the editor. */
		background?: string;
		label: string;
		/** How far the whole drawing is made larger to fill the view. */
		most?: number;
		/** Takes a press before it moves the drawing. */
		onpress?: (event: PointerEvent, at: Point) => boolean;
		/** A press that moved nothing. */
		ontap?: (event: PointerEvent, at: Point) => void;
		ondouble?: (at: Point) => void;
		/** Takes a key before it zooms. */
		onkey?: (event: KeyboardEvent) => boolean;
		/** Over the drawing. `place` turns a point of the drawing into one of the pane. */
		over?: Snippet<[(p: Point) => Point]>;
	}
	let { svg, zoom = $bindable(1), background = '', label, most = 2, onpress, ontap, ondouble, onkey, over }: Props = $props();

	let stage = $state<HTMLDivElement>();
	let holder = $state<HTMLDivElement>();
	let width = $state(0);
	let height = $state(0);
	let size = $state.raw({ width: 100, height: 100 });
	/** The corner of the drawing, in its own measure. */
	let origin = $state.raw({ x: 0, y: 0 });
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
		const next = box && box.length === 4 ? { x: box[0]!, y: box[1]! } : { x: 0, y: 0 };
		untrack(() => {
			// What is in view stays where it is when the drawing grows to the left or top.
			if (own) at = { x: at.x + (next.x - origin.x) * zoom, y: at.y + (next.y - origin.y) * zoom };
			origin = next;
		});
		el.setAttribute('width', '100%');
		el.setAttribute('height', '100%');
		el.style.cssText += ';display:block;max-width:none';
	});
	const place = (p: Point): Point => ({ x: at.x + (p.x - origin.x) * zoom, y: at.y + (p.y - origin.y) * zoom });
	export function toDrawing(clientX: number, clientY: number): Point {
		const box = stage!.getBoundingClientRect();
		return { x: (clientX - box.left - at.x) / zoom + origin.x, y: (clientY - box.top - at.y) / zoom + origin.y };
	}
	/** The part of the drawing's space that is in view. */
	export const view = () => ({ x: origin.x - at.x / zoom, y: origin.y - at.y / zoom, width: width / zoom, height: height / zoom });
	/** From now on it does not move by itself. */
	export const hold = () => void (own = true);
	export const focus = () => stage?.focus({ preventScroll: true });
	export function fit() {
		own = false;
		if (!width || !height) return;
		zoom = Math.min((width - 32) / size.width, (height - 32) / size.height, most);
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
	let tap: { x: number; y: number } | undefined;
	function down(event: PointerEvent) {
		const free = !fingers.size && event.button === 0;
		if (free && onpress?.(event, toDrawing(event.clientX, event.clientY))) return;
		if (event.button === 2) return;
		tap = free ? { x: event.clientX, y: event.clientY } : undefined;
		stage!.setPointerCapture(event.pointerId);
		fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
	}
	function move(event: PointerEvent) {
		const before = fingers.get(event.pointerId);
		if (!before) return;
		const now = { x: event.clientX, y: event.clientY };
		if (tap && Math.hypot(now.x - tap.x, now.y - tap.y) < 5) return;
		tap = undefined;
		const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
		const share = other ? 0.5 : 1;
		fingers.set(event.pointerId, now);
		own = true;
		at = { x: at.x + (now.x - before.x) * share, y: at.y + (now.y - before.y) * share };
		if (!other) return;
		const box = stage!.getBoundingClientRect();
		zoomBy(Math.hypot(now.x - other.x, now.y - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y)), (now.x + other.x) / 2 - box.left, (now.y + other.y) / 2 - box.top);
	}
	function up(event: PointerEvent) {
		fingers.delete(event.pointerId);
		if (tap && event.type === 'pointerup') ontap?.(event, toDrawing(event.clientX, event.clientY));
		tap = undefined;
	}
	function key(event: KeyboardEvent) {
		if (onkey?.(event)) return event.preventDefault();
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === '+' || event.key === '=') zoomBy(1.2);
		else if (event.key === '-') zoomBy(1 / 1.2);
		else if (event.key === '0') fit();
		else return;
		event.preventDefault();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="stage" role={onpress ? 'application' : 'img'} aria-label={label} tabindex="0" bind:this={stage} bind:clientWidth={width} bind:clientHeight={height} style:background onwheel={wheel} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} ondblclick={(e) => (ondouble ? ondouble(toDrawing(e.clientX, e.clientY)) : fit())} onkeydown={key}>
	<div class="holder" bind:this={holder} style:left="{at.x}px" style:top="{at.y}px" style:width="{size.width * zoom}px" style:height="{size.height * zoom}px"></div>
	{@render over?.(place)}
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

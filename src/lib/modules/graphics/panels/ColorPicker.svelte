<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import { untrack } from 'svelte';
	import { cssColor, parseHex, toHex, type Rgba } from '../image/raster';

	/**
	 * Saturation/brightness square, hue slider and opacity slider for one
	 * colour (`#rrggbbaa`). Hue and saturation are kept while dragging through
	 * greys and black, where the colour alone would lose them.
	 */
	let { value, onchange }: { value: string; onchange: (hex: string) => void } = $props();

	let hsv = $state({ h: 0, s: 0, v: 0 });
	let alpha = $state(255);
	let emitted = '';

	// Follow outside changes (palette clicks, the hex field) but not our own.
	$effect(() => {
		const v = value;
		if (v === emitted) return;
		const [r, g, b, a] = parseHex(v);
		const next = rgbToHsv(r, g, b);
		const old = untrack(() => hsv);
		// Greys carry no hue, black no saturation: keep the ones we had.
		hsv = { h: next.s === 0 || next.v === 0 ? old.h : next.h, s: next.v === 0 ? old.s : next.s, v: next.v };
		alpha = a;
	});

	function emit() {
		const [r, g, b] = hsvToRgb(hsv.h, hsv.s, hsv.v);
		emitted = toHex([r, g, b, alpha] as Rgba);
		onchange(emitted);
	}

	function rgbToHsv(r: number, g: number, b: number) {
		r /= 255;
		g /= 255;
		b /= 255;
		const max = Math.max(r, g, b);
		const d = max - Math.min(r, g, b);
		let h = 0;
		if (d) {
			if (max === r) h = ((g - b) / d) % 6;
			else if (max === g) h = (b - r) / d + 2;
			else h = (r - g) / d + 4;
			h *= 60;
			if (h < 0) h += 360;
		}
		return { h, s: max ? d / max : 0, v: max };
	}

	function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
		const f = (n: number) => {
			const k = (n + h / 60) % 6;
			return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
		};
		return [f(5), f(3), f(1)];
	}

	/** Pointer drag on an element, reporting the position as 0..1 on both axes. */
	function drag(node: HTMLElement, onmove: (x: number, y: number) => void) {
		let handler = onmove;
		const at = (e: PointerEvent) => {
			const r = node.getBoundingClientRect();
			handler(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
		};
		const down = (e: PointerEvent) => {
			if (e.button !== 0) return;
			node.setPointerCapture(e.pointerId);
			at(e);
		};
		const move = (e: PointerEvent) => {
			if (node.hasPointerCapture(e.pointerId)) at(e);
		};
		node.addEventListener('pointerdown', down);
		node.addEventListener('pointermove', move);
		return {
			update: (next: typeof onmove) => (handler = next),
			destroy: () => {
				node.removeEventListener('pointerdown', down);
				node.removeEventListener('pointermove', move);
			}
		};
	}

	function key(event: KeyboardEvent, apply: (dx: number, dy: number) => void) {
		const step = event.shiftKey ? 0.1 : 0.01;
		const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
		const m = moves[event.key];
		if (!m) return;
		event.preventDefault();
		apply(...m);
	}

	const clamp = (n: number) => Math.min(1, Math.max(0, n));
	const hueColor = $derived(`hsl(${hsv.h} 100% 50%)`);
	const solid = $derived(cssColor(toHex([...hsvToRgb(hsv.h, hsv.s, hsv.v), 255] as Rgba)));
</script>

<div class="picker">
	<div
		class="sv"
		style:--hue={hueColor}
		role="slider"
		tabindex="0"
		aria-label="Saturation and brightness"
		aria-valuetext={t(`saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`)}
		aria-valuenow={Math.round(hsv.v * 100)}
		use:drag={(x, y) => {
			hsv = { ...hsv, s: x, v: 1 - y };
			emit();
		}}
		onkeydown={(e) =>
			key(e, (dx, dy) => {
				hsv = { ...hsv, s: clamp(hsv.s + dx), v: clamp(hsv.v - dy) };
				emit();
			})}
	>
		<span class="thumb" style:left="{hsv.s * 100}%" style:top="{(1 - hsv.v) * 100}%" style:background={solid}></span>
	</div>
	<div
		class="bar hue"
		role="slider"
		tabindex="0"
		aria-label="Hue"
		aria-valuemin={0}
		aria-valuemax={360}
		aria-valuenow={Math.round(hsv.h)}
		use:drag={(x) => {
			hsv = { ...hsv, h: x * 359.9 };
			emit();
		}}
		onkeydown={(e) =>
			key(e, (dx) => {
				hsv = { ...hsv, h: Math.min(359.9, Math.max(0, hsv.h + dx * 360)) };
				emit();
			})}
	>
		<span class="thumb" style:left="{(hsv.h / 360) * 100}%" style:background={hueColor}></span>
	</div>
	<div
		class="bar alpha"
		style:--solid={solid}
		role="slider"
		tabindex="0"
		aria-label="Opacity"
		aria-valuemin={0}
		aria-valuemax={255}
		aria-valuenow={alpha}
		use:drag={(x) => {
			alpha = Math.round(x * 255);
			emit();
		}}
		onkeydown={(e) =>
			key(e, (dx) => {
				alpha = Math.round(clamp(alpha / 255 + dx) * 255);
				emit();
			})}
	>
		<span class="thumb" style:left="{(alpha / 255) * 100}%" style:background={cssColor(value)}></span>
	</div>
</div>

<style>
	.picker {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.sv {
		position: relative;
		height: 130px;
		border-radius: var(--cc-radius-sm);
		background:
			linear-gradient(to top, #000, transparent),
			linear-gradient(to right, #fff, var(--hue));
		cursor: crosshair;
		touch-action: none;
	}
	.bar {
		position: relative;
		height: 12px;
		border-radius: 6px;
		cursor: ew-resize;
		touch-action: none;
	}
	.hue {
		background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
	}
	.alpha {
		background:
			linear-gradient(to right, transparent, var(--solid)),
			repeating-conic-gradient(#d9d9d9 0 25%, #fff 0 50%) 0 0 / 8px 8px;
	}
	.thumb {
		position: absolute;
		top: 50%;
		width: 12px;
		height: 12px;
		border: 2px solid #fff;
		border-radius: 50%;
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
		transform: translate(-50%, -50%);
		pointer-events: none;
	}
	.sv:focus-visible,
	.bar:focus-visible {
		outline: 2px solid var(--cc-focus-ring);
		outline-offset: 1px;
	}
</style>

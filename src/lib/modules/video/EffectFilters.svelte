<script lang="ts">
	import { keyVector, toneMatrix, vignetteAt } from '#lib/core/color/tone.ts';
	import type { Crop, Effects } from './layout';

	/**
	 * The effects of a clip that CSS filters do not have, as SVG filters:
	 * `id-key` makes a colour transparent, `id-fx` does the rest. The size is
	 * that of the whole picture on screen.
	 */
	let { id, effects, width, height, crop }: { id: string; effects: Effects; width: number; height: number; crop: Crop } = $props();

	const tone = $derived(toneMatrix(effects));
	const key = $derived(effects.key && keyVector(effects.key));
	const kernel = $derived(`0 ${-effects.sharpen} 0 ${-effects.sharpen} ${1 + 4 * effects.sharpen} ${-effects.sharpen} 0 ${-effects.sharpen} 0`);
	const colors = (m: number[]) => [0, 1, 2].map((r) => `${m[r * 4]} ${m[r * 4 + 1]} ${m[r * 4 + 2]} 0 ${m[r * 4 + 3]}`).join(' ') + ' 0 0 0 1 0';

	const area = $derived({
		x: width * crop.left,
		y: height * crop.top,
		width: Math.max(1, width * (1 - crop.left - crop.right)),
		height: Math.max(1, height * (1 - crop.top - crop.bottom))
	});
	/** The dark corners as a picture to multiply with. */
	const corners = $derived.by(() => {
		if (!effects.vignette) return '';
		const stops = Array.from({ length: 17 }, (_, i) => {
			const v = Math.round(vignetteAt(effects.vignette, i / 16) * 255);
			return `<stop offset='${i / 16}' stop-color='rgb(${v},${v},${v})'/>`;
		}).join('');
		const { width: w, height: h } = area;
		return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><radialGradient id='g' gradientUnits='userSpaceOnUse' cx='${w / 2}' cy='${h / 2}' r='${Math.hypot(w, h) / 2}'>${stops}</radialGradient><rect width='100%' height='100%' fill='url(#g)'/></svg>`)}`;
	});
</script>

<svg width="0" height="0" aria-hidden="true">
	{#if key}
		<filter id="{id}-key" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
			<feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 {key[0]} {key[1]} {key[2]} {key[3]} 0" />
		</filter>
	{/if}
	<filter id="{id}-fx" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
		{#if tone}<feColorMatrix type="matrix" values={colors(tone)} />{/if}
		{#if effects.sharpen > 0}<feConvolveMatrix order="3" kernelMatrix={kernel} edgeMode="duplicate" preserveAlpha="true" />{/if}
		{#if effects.vignette > 0}
			<feComponentTransfer result="picture" />
			<feImage href={corners} {...area} preserveAspectRatio="none" result="corners" />
			<feComposite in="picture" in2="corners" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" />
		{/if}
	</filter>
</svg>

<style>
	svg {
		position: absolute;
	}
</style>

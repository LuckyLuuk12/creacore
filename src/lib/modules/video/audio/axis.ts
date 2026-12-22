/** The sound views share the timeline's zoom and scroll position. */
import type { VideoModel } from '../video-model.svelte';
import { clipEnd, gainAt, type Clip } from '../timeline';

const STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
export const tickStep = (scale: number) => STEPS.find((s) => s * scale >= 72) ?? 600;

export const xOf = (model: VideoModel, time: number) => time * model.scale - model.scrollLeft;
export const timeOf = (model: VideoModel, x: number) => Math.max(0, (x + model.scrollLeft) / model.scale);
/** Seconds in the clip's file at a time on the timeline, and back. */
export const fileTime = (clip: Clip, time: number) => clip.in + (time - clip.start) * clip.speed;
export const lineTime = (clip: Clip, t: number) => clip.start + (t - clip.in) / clip.speed;
export const clipAt = (clips: readonly Clip[], time: number) => clips.find((c) => time >= c.start && time < clipEnd(c));
export const volumeAt = (clip: Clip, time: number) => clip.volume * gainAt(clip.envelope, time - clip.start);

/** Ctrl and the wheel zooms, a sideways wheel (or Shift) scrolls. True when it did either. */
export function wheel(model: VideoModel, event: WheelEvent, x: number): boolean {
	if (event.ctrlKey || event.metaKey) {
		const time = timeOf(model, x);
		model.scale = Math.min(800, Math.max(2, model.scale * (event.deltaY < 0 ? 1.2 : 1 / 1.2)));
		// Once the timeline has its new width.
		requestAnimationFrame(() => model.scrollTo?.(time * model.scale - x));
		return true;
	}
	const by = event.deltaX || (event.shiftKey ? event.deltaY : 0);
	if (by) model.scrollTo?.(model.scrollLeft + by);
	return !!by;
}

export interface Colors {
	bg: string;
	fg: string;
	muted: string;
	subtle: string;
	accent: string;
	border: string;
	danger: string;
	font: string;
}

export function colorsOf(element: Element): Colors {
	const style = getComputedStyle(element);
	const get = (name: string) => style.getPropertyValue(name).trim();
	return { bg: get('--cc-bg-editor'), fg: get('--cc-fg'), muted: get('--cc-fg-muted'), subtle: get('--cc-fg-subtle'), accent: get('--cc-accent'), border: get('--cc-border'), danger: get('--cc-danger'), font: style.fontFamily };
}

/** A canvas ready to draw on in CSS pixels. */
export function prepare(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D {
	const ratio = window.devicePixelRatio || 1;
	canvas.width = Math.max(1, Math.round(width * ratio));
	canvas.height = Math.max(1, Math.round(height * ratio));
	const g = canvas.getContext('2d')!;
	g.setTransform(ratio, 0, 0, ratio, 0, 0);
	return g;
}

export function drawGrid(g: CanvasRenderingContext2D, model: VideoModel, width: number, height: number, color: string): void {
	const step = tickStep(model.scale);
	g.fillStyle = color;
	for (let t = Math.ceil(model.scrollLeft / model.scale / step) * step; xOf(model, t) < width; t += step) g.fillRect(Math.round(xOf(model, t)), 0, 1, height);
}

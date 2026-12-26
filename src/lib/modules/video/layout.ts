/**
 * Where a picture clip sits in the frame, and how it looks. Pure geometry so
 * the preview (CSS) and the export (FFmpeg) place pictures the same way.
 *
 * A picture starts fitted into the frame (text at its own size). `scale`
 * grows it from there, `x` and `y` move its centre away from the frame's
 * centre (in frame pixels), and `crop` hides edges in place, as fractions of
 * the picture. Rotation and flips turn the visible (cropped) part around its
 * own centre.
 */
import { NO_TONE, toneMatrix, type ColorKey, type Tone } from '#lib/core/color/tone.ts';

export interface Crop {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface Transform {
	x: number;
	y: number;
	scale: number;
	/** Degrees, clockwise. */
	rotation: number;
	/** 0 to 1. */
	opacity: number;
	flipH: boolean;
	flipV: boolean;
	crop: Crop;
}

export interface Effects extends Tone {
	/** 1 is unchanged; 0 black, 2 twice as bright. */
	brightness: number;
	/** 1 is unchanged; 0 flat grey. */
	contrast: number;
	/** 1 is unchanged; 0 grey, 3 vivid. */
	saturation: number;
	/** Blur radius in frame pixels. */
	blur: number;
	/** 0 to 2: crisper edges. */
	sharpen: number;
	/** 0 to 1: darker corners. */
	vignette: number;
	/** A colour that is made transparent, such as a green screen. */
	key?: ColorKey;
	/** Seconds the picture fades in at its start and out at its end. */
	fadeIn: number;
	fadeOut: number;
}

export const IDENTITY: Transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, crop: { left: 0, top: 0, right: 0, bottom: 0 } };
export const NO_EFFECTS: Effects = { brightness: 1, contrast: 1, saturation: 1, blur: 0, sharpen: 0, vignette: 0, ...NO_TONE, fadeIn: 0, fadeOut: 0 };
export const DEFAULT_KEY: ColorKey = { color: '#00b140', strength: 0.4, softness: 0.15 };
/** Smallest part of a picture cropping leaves. */
export const MIN_VISIBLE = 0.02;
export const MAX_SCALE = 50;

export interface Size {
	width: number;
	height: number;
}

export interface Placement {
	/** The whole (uncropped) picture in frame pixels, before rotation. */
	left: number;
	top: number;
	width: number;
	height: number;
	/** Centre and size of the visible part; rotation turns around this centre. */
	cx: number;
	cy: number;
	cropWidth: number;
	cropHeight: number;
}

export function transformOf(value: Partial<Transform> | undefined): Transform {
	return { ...IDENTITY, ...value, crop: { ...IDENTITY.crop, ...value?.crop } };
}

export function effectsOf(value: Partial<Effects> | undefined): Effects {
	return { ...NO_EFFECTS, ...value };
}

export const isIdentity = (t: Transform) => JSON.stringify(t) === JSON.stringify(IDENTITY);

/** Size of a picture at scale 1: fitted into the frame, or as it is (`fit` false, for text). */
export function baseSize(frame: Size, source: Size, fit = true): Size {
	if (!(source.width > 0 && source.height > 0)) return { ...frame };
	if (!fit) return { ...source };
	const s = Math.min(frame.width / source.width, frame.height / source.height);
	return { width: source.width * s, height: source.height * s };
}

export function place(frame: Size, base: Size, t: Transform): Placement {
	const width = base.width * t.scale;
	const height = base.height * t.scale;
	const left = frame.width / 2 + t.x - width / 2;
	const top = frame.height / 2 + t.y - height / 2;
	const { left: l, top: tp, right: r, bottom: b } = t.crop;
	return {
		left,
		top,
		width,
		height,
		cx: left + width * (l + (1 - l - r) / 2),
		cy: top + height * (tp + (1 - tp - b) / 2),
		cropWidth: width * (1 - l - r),
		cropHeight: height * (1 - tp - b)
	};
}

const rotate = (x: number, y: number, degrees: number) => {
	const a = (degrees * Math.PI) / 180;
	return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
};

/** Corners of the visible part in frame pixels, rotated: top left, top right, bottom right, bottom left. */
export function corners(p: Placement, t: Transform): { x: number; y: number }[] {
	return [
		[-1, -1],
		[1, -1],
		[1, 1],
		[-1, 1]
	].map(([sx, sy]) => {
		const r = rotate((sx! * p.cropWidth) / 2, (sy! * p.cropHeight) / 2, t.rotation);
		return { x: p.cx + r.x, y: p.cy + r.y };
	});
}

/** Clamps a crop so some of the picture stays. */
export function clampCrop(c: Crop): Crop {
	const f = (n: number) => Math.min(1 - MIN_VISIBLE, Math.max(0, n || 0));
	let { left, top, right, bottom } = { left: f(c.left), top: f(c.top), right: f(c.right), bottom: f(c.bottom) };
	if (left + right > 1 - MIN_VISIBLE) right = 1 - MIN_VISIBLE - left;
	if (top + bottom > 1 - MIN_VISIBLE) bottom = 1 - MIN_VISIBLE - top;
	return { left, top, right, bottom };
}

/**
 * Changes the crop and keeps the rest of the picture where it is on screen.
 * Rotation turns around the visible part's centre, which moves with the
 * crop, so a rotated picture is shifted back into place.
 */
export function withCrop(frame: Size, base: Size, t: Transform, crop: Crop): Transform {
	const next = { ...t, crop: clampCrop(crop) };
	const a = place(frame, base, t);
	const b = place(frame, base, next);
	const dx = a.cx - b.cx;
	const dy = a.cy - b.cy;
	const r = rotate(dx, dy, t.rotation);
	return { ...next, x: t.x + dx - r.x, y: t.y + dy - r.y };
}

/** Changes the scale around the visible part's centre. */
export function withScale(frame: Size, base: Size, t: Transform, scale: number): Transform {
	const s = Math.min(MAX_SCALE, Math.max(0.01, scale));
	const before = place(frame, base, t);
	const next = { ...t, scale: s };
	const after = place(frame, base, next);
	return { ...next, x: t.x + before.cx - after.cx, y: t.y + before.cy - after.cy };
}

/** Moves the visible part's centre to (`cx`, `cy`) in frame pixels. */
export function withCenter(frame: Size, base: Size, t: Transform, cx: number, cy: number): Transform {
	const p = place(frame, base, t);
	return { ...t, x: t.x + cx - p.cx, y: t.y + cy - p.cy };
}

/** Visible part fitted into the frame (`fill` false) or covering it, upright and centred. */
export function framed(frame: Size, base: Size, t: Transform, fill: boolean): Transform {
	const { left: l, top: tp, right: r, bottom: b } = t.crop;
	const w = base.width * (1 - l - r);
	const h = base.height * (1 - tp - b);
	const s = (fill ? Math.max : Math.min)(frame.width / w, frame.height / h);
	const scaled = { ...t, rotation: 0, scale: Math.min(MAX_SCALE, s) };
	return withCenter(frame, base, scaled, frame.width / 2, frame.height / 2);
}

/** Opacity of a picture `t` seconds into a clip of `length` seconds, with its fades. */
export function fadeAt(e: Effects, t: number, length: number): number {
	let o = 1;
	if (e.fadeIn > 0 && t < e.fadeIn) o = Math.min(o, Math.max(0, t / e.fadeIn));
	if (e.fadeOut > 0 && t > length - e.fadeOut) o = Math.min(o, Math.max(0, (length - t) / e.fadeOut));
	return o;
}

/** Whether the effects need the filter that `EffectFilters.svelte` draws under the name `id` + `-fx`. */
export const needsFilter = (e: Effects): boolean => !!toneMatrix(e) || e.sharpen > 0 || e.vignette > 0;

/**
 * CSS filter for the effects; `pixel` is the size of one frame pixel on
 * screen, `id` the name of the clip's own SVG filters. The exports follow
 * the same order.
 */
export function cssFilter(e: Effects, pixel: number, id = ''): string {
	const parts: string[] = [];
	if (e.key && id) parts.push(`url(#${id}-key)`);
	if (e.brightness !== 1) parts.push(`brightness(${e.brightness})`);
	if (e.contrast !== 1) parts.push(`contrast(${e.contrast})`);
	if (e.saturation !== 1) parts.push(`saturate(${e.saturation})`);
	if (id && needsFilter(e)) parts.push(`url(#${id}-fx)`);
	if (e.blur > 0) parts.push(`blur(${(e.blur * pixel).toFixed(2)}px)`);
	return parts.join(' ');
}

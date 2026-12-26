/** What the media library keeps about files, and how it filters them. */
import { mediaKind, type MediaKind } from '#lib/modules/files/media.ts';

export interface Marks {
	/** 0 (none) to 5. */
	rating: number;
	tags: string[];
}
export interface MediaFile {
	/** Relative to the folder, with "/". */
	path: string;
	kind: MediaKind;
	size: number;
	modified: number;
}
/** Marks by path. Kept in the folder itself, so they move along with it. */
export type MarkMap = ReadonlyMap<string, Marks>;
export const MARKS_FILE = '.creacore/media.json';
const NONE: Marks = { rating: 0, tags: [] };

export function parseMarks(text: string): Map<string, Marks> {
	const out = new Map<string, Marks>();
	const data = JSON.parse(text) as { files?: unknown };
	if (!data || typeof data !== 'object' || typeof data.files !== 'object' || !data.files) throw new Error('This is not a list of media marks.');
	for (const [path, value] of Object.entries(data.files as Record<string, unknown>)) {
		const v = (value ?? {}) as { rating?: unknown; tags?: unknown };
		const rating = typeof v.rating === 'number' ? Math.min(5, Math.max(0, Math.round(v.rating))) : 0;
		const tags = Array.isArray(v.tags) ? [...new Set(v.tags.filter((t): t is string => typeof t === 'string' && !!t.trim()))] : [];
		if (rating || tags.length) out.set(path, { rating, tags });
	}
	return out;
}

export function writeMarks(marks: MarkMap): string {
	const files: Record<string, Partial<Marks>> = {};
	for (const path of [...marks.keys()].sort()) {
		const m = marks.get(path)!;
		if (m.rating || m.tags.length) files[path] = { ...(m.rating ? { rating: m.rating } : {}), ...(m.tags.length ? { tags: m.tags } : {}) };
	}
	return `${JSON.stringify({ version: 1, files }, null, '\t')}\n`;
}

/** The marks after a file or folder got another path. */
export function moveMarks(marks: MarkMap, from: string, to: string): Map<string, Marks> {
	return new Map([...marks].map(([p, m]) => [p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p, m]));
}

export type SortBy = 'name' | 'newest' | 'largest' | 'rating';
export interface Filter {
	text: string;
	kinds: ReadonlySet<MediaKind>;
	rating: number;
	tag: string;
	color?: string;
	sort: SortBy;
}

export function mediaOf(path: string, size = 0, modified = 0): MediaFile | undefined {
	const kind = mediaKind(path);
	return kind && { path, kind, size, modified };
}

export function filterMedia(files: readonly MediaFile[], marks: MarkMap, filter: Filter, colors?: ReadonlyMap<string, readonly Rgb[]>): MediaFile[] {
	const collator = new Intl.Collator(undefined, { numeric: true });
	const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
	const wanted = filter.color ? hexToRgb(filter.color) : undefined;
	const list = files.filter((f) => {
		const m = marks.get(f.path) ?? NONE;
		if (filter.kinds.size && !filter.kinds.has(f.kind)) return false;
		if (m.rating < filter.rating) return false;
		if (filter.tag && !m.tags.includes(filter.tag)) return false;
		if (wanted && !(colors?.get(f.path) ?? []).some((c) => colorDistance(c, wanted) < 0.12)) return false;
		if (!words.length) return true;
		const text = `${f.path} ${m.tags.map((t) => `#${t}`).join(' ')}`.toLowerCase();
		return words.every((w) => text.includes(w));
	});
	const name = (a: MediaFile, b: MediaFile) => collator.compare(a.path, b.path);
	const by: Record<SortBy, (a: MediaFile, b: MediaFile) => number> = {
		name,
		newest: (a, b) => b.modified - a.modified || name(a, b),
		largest: (a, b) => b.size - a.size || name(a, b),
		rating: (a, b) => (marks.get(b.path)?.rating ?? 0) - (marks.get(a.path)?.rating ?? 0) || name(a, b)
	};
	return list.sort(by[filter.sort]);
}

// ---- colours -----------------------------------------------------------------------

export type Rgb = readonly [number, number, number];

export function hexToRgb(hex: string): Rgb {
	const n = parseInt(hex.slice(1), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function oklab([r, g, b]: Rgb): [number, number, number] {
	const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
	const [lr, lg, lb] = [lin(r), lin(g), lin(b)];
	const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
	const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
	const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
	return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** How different two colours look; lightness counts half, so "blue" also finds dark blue. */
export function colorDistance(a: Rgb, b: Rgb): number {
	const [x, y] = [oklab(a), oklab(b)];
	return Math.hypot((x[0] - y[0]) / 2, x[1] - y[1], x[2] - y[2]);
}

/** The colours that take up most of a picture (RGBA bytes), the largest first. */
export function mainColors(pixels: Uint8ClampedArray | Uint8Array, count = 4): Rgb[] {
	const buckets = new Map<number, [number, number, number, number]>();
	let seen = 0;
	for (let i = 0; i + 3 < pixels.length; i += 4) {
		if (pixels[i + 3]! < 128) continue;
		seen++;
		const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
		const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
		const bucket = buckets.get(key) ?? [0, 0, 0, 0];
		bucket[0] += r;
		bucket[1] += g;
		bucket[2] += b;
		bucket[3]++;
		buckets.set(key, bucket);
	}
	const sorted = [...buckets.values()].sort((a, b) => b[3] - a[3]);
	const out: { color: Rgb; n: number }[] = [];
	for (const [r, g, b, n] of sorted) {
		const color: Rgb = [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
		const near = out.find((o) => colorDistance(o.color, color) < 0.08);
		if (near) near.n += n;
		else out.push({ color, n });
	}
	return out
		.filter((o) => o.n >= seen * 0.04)
		.sort((a, b) => b.n - a.n)
		.slice(0, count)
		.map((o) => o.color);
}

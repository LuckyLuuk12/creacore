/** Large pictures go through a model in overlapping parts, of which only the middle is used. */

export interface Tile {
	/** What the model gets. */
	x: number;
	y: number;
	w: number;
	h: number;
	/** The part of it that is kept, in picture pixels. */
	keep: { x: number; y: number; w: number; h: number };
}

export function tiles(width: number, height: number, size: number, overlap: number): Tile[] {
	const cuts = (length: number) => {
		const step = size - overlap * 2;
		const parts: [from: number, to: number][] = [];
		for (let at = 0; at < length; at += step) {
			// No sliver at the end: the part before it takes it along.
			const last = length - at <= step + overlap;
			parts.push([at, last ? length : at + step]);
			if (last) break;
		}
		return parts;
	};
	const list: Tile[] = [];
	for (const [y0, y1] of cuts(height))
		for (const [x0, x1] of cuts(width)) {
			const x = Math.max(0, x0 - overlap);
			const y = Math.max(0, y0 - overlap);
			list.push({ x, y, w: Math.min(width, x1 + overlap) - x, h: Math.min(height, y1 + overlap) - y, keep: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
		}
	return list;
}

import { expect, it } from 'vitest';
import { tiles } from './tiles';

it('covers every pixel once, with parts no larger than the model takes', () => {
	for (const [w, h] of [[1, 1], [100, 30], [192, 192], [193, 385], [177, 1000]] as const) {
		const seen = new Uint8Array(w * h);
		for (const t of tiles(w, h, 192, 8)) {
			expect(t.w <= 192 && t.h <= 192 && t.x >= 0 && t.y >= 0 && t.x + t.w <= w && t.y + t.h <= h).toBe(true);
			expect(t.keep.x >= t.x && t.keep.x + t.keep.w <= t.x + t.w).toBe(true);
			for (let y = t.keep.y; y < t.keep.y + t.keep.h; y++) for (let x = t.keep.x; x < t.keep.x + t.keep.w; x++) seen[y * w + x]!++;
		}
		expect(seen.every((n) => n === 1)).toBe(true);
	}
});

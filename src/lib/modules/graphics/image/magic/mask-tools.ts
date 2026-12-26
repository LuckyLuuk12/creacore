export interface Mask {
	width: number;
	height: number;
	/** 1 is selected. */
	data: Uint8Array;
}

/** Drops specks and fills pinholes; with a point, only the part it is in stays. */
export function polishMask({ width: w, height: h, data }: Mask, point?: { x: number; y: number }): Uint8Array {
	const label = new Int32Array(w * h);
	const parts: { value: number; size: number; border: boolean }[] = [{ value: 0, size: 0, border: false }];
	const stack: number[] = [];
	let total = 0;
	for (let start = 0; start < data.length; start++) {
		if (data[start]) total++;
		if (label[start]) continue;
		const value = data[start]!;
		const id = parts.length;
		const part = { value, size: 0, border: false };
		parts.push(part);
		label[start] = id;
		stack.push(start);
		while (stack.length) {
			const i = stack.pop()!;
			const x = i % w;
			part.size++;
			if (x === 0 || x === w - 1 || i < w || i >= w * (h - 1)) part.border = true;
			for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
				if (j < 0 || j >= data.length || label[j] || data[j] !== value) continue;
				label[j] = id;
				stack.push(j);
			}
		}
	}
	const small = total * 0.01;
	const wanted = point ? label[point.y * w + point.x]! : 0;
	return data.map((value, i) => {
		const part = parts[label[i]!]!;
		if (value) return (wanted ? label[i] === wanted : part.size >= small) ? 1 : 0;
		return !part.border && part.size < small ? 1 : 0;
	});
}

/** Makes a mask larger (or smaller, below 0) by some pixels, with round corners. */
export function growMask({ width: w, height: h, data }: Mask, by: number): Uint8Array {
	const value = by > 0 ? 1 : 0;
	const r = Math.abs(Math.round(by));
	const out = data.slice();
	if (!r) return out;
	const disc: [number, number][] = [];
	for (let y = -r; y <= r; y++) disc.push([y, Math.floor(Math.sqrt(r * r + r * 0.5 - y * y))]);
	for (let y = 0, i = 0; y < h; y++)
		for (let x = 0; x < w; x++, i++) {
			if (data[i] !== value) continue;
			// Only pixels on the edge reach anything new.
			if ((x > 0 ? data[i - 1] : value) === value && (x < w - 1 ? data[i + 1] : value) === value && (y > 0 ? data[i - w] : value) === value && (y < h - 1 ? data[i + w] : value) === value) continue;
			for (const [dy, half] of disc) {
				const row = y + dy;
				if (row < 0 || row >= h) continue;
				out.fill(value, row * w + Math.max(0, x - half), row * w + Math.min(w, x + half + 1));
			}
		}
	return out;
}

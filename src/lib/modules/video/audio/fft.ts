/** Fourier transform of `size` (a power of two) complex values, in place. */
export class Fft {
	#cos: Float64Array;
	#sin: Float64Array;
	#order: Uint32Array;

	constructor(readonly size: number) {
		this.#cos = new Float64Array(size / 2);
		this.#sin = new Float64Array(size / 2);
		for (let i = 0; i < size / 2; i++) {
			this.#cos[i] = Math.cos((2 * Math.PI * i) / size);
			this.#sin[i] = Math.sin((2 * Math.PI * i) / size);
		}
		const bits = Math.log2(size);
		this.#order = new Uint32Array(size);
		for (let i = 0; i < size; i++) {
			let r = 0;
			for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
			this.#order[i] = r;
		}
	}

	forward(re: Float64Array, im: Float64Array): void {
		const { size } = this;
		for (let i = 0; i < size; i++) {
			const j = this.#order[i]!;
			if (j > i) {
				[re[i], re[j]] = [re[j]!, re[i]!];
				[im[i], im[j]] = [im[j]!, im[i]!];
			}
		}
		for (let half = 1; half < size; half *= 2) {
			const step = size / (half * 2);
			for (let start = 0; start < size; start += half * 2) {
				for (let k = 0; k < half; k++) {
					const c = this.#cos[k * step]!;
					const s = this.#sin[k * step]!;
					const a = start + k;
					const b = a + half;
					const x = re[b]! * c + im[b]! * s;
					const y = im[b]! * c - re[b]! * s;
					re[b] = re[a]! - x;
					im[b] = im[a]! - y;
					re[a]! += x;
					im[a]! += y;
				}
			}
		}
	}

	/** Back again, scaled so that it undoes `forward`. */
	inverse(re: Float64Array, im: Float64Array): void {
		this.forward(im, re);
		for (let i = 0; i < this.size; i++) {
			re[i]! /= this.size;
			im[i]! /= this.size;
		}
	}
}

export function hann(size: number): Float64Array {
	return Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
}

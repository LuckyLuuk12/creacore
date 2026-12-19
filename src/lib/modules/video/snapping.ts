/**
 * Snapping to the playhead that does not pull from afar: a moving edge (or
 * the cut line) passes freely until it reaches the playhead or crosses it,
 * then sticks there. Breaking free takes `release` more travel, in either
 * direction, so the playhead is easy to hit and easy to keep.
 */
export class StickySnap {
	#last: number | undefined;
	#stuck = false;

	get stuck(): boolean {
		return this.#stuck;
	}

	/** Starts over; `from` is where the edge is now, so crossing is noticed from the first move. */
	reset(from?: number): void {
		this.#last = from;
		this.#stuck = false;
	}

	/**
	 * Where `value` goes with the playhead at `target`. `touch` is how close
	 * counts as reaching it (about a pixel), `release` how far past it the
	 * pointer must go to let go (both in the same unit as `value`).
	 */
	apply(value: number, target: number | undefined, touch: number, release: number): number {
		const last = this.#last;
		this.#last = value;
		if (target === undefined) {
			this.#stuck = false;
			return value;
		}
		if (this.#stuck) {
			if (Math.abs(value - target) <= release) return target;
			this.#stuck = false;
			return value;
		}
		const crossed = last !== undefined && (last - target) * (value - target) < 0;
		if (crossed || Math.abs(value - target) <= touch) {
			this.#stuck = true;
			return target;
		}
		return value;
	}
}

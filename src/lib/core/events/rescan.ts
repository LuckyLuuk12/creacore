/**
 * Repeats work that takes as long as a folder is large, such as listing all
 * its files. Never runs twice at once, always finishes what it started, and
 * rests between runs in proportion to how long one takes: on a whole disk
 * something changes all the time.
 */
export class Rescan {
	#timer: ReturnType<typeof setTimeout> | undefined;
	#running = false;
	#again: 'later' | 'now' | undefined;
	#took = 0;

	constructor(
		private readonly work: () => Promise<void>,
		private readonly delay = 1500,
		private readonly rest = 20
	) {}

	/** After something changed. */
	later(): void {
		if (this.#running) this.#again ??= 'later';
		else if (this.#timer === undefined) this.#wait(Math.max(this.delay, this.#took * this.rest));
	}

	/** For another folder: what is waiting goes first, what is running is followed by a new run. */
	now(): void {
		if (this.#running) this.#again = 'now';
		else this.#wait(0);
	}

	/** Forgets what is waiting. */
	cancel(): void {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		this.#again = undefined;
	}

	#wait(ms: number): void {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.#run();
		}, ms);
	}

	async #run(): Promise<void> {
		this.#running = true;
		const began = performance.now();
		try {
			await this.work();
		} catch (error) {
			console.error('Looking again failed', error);
		}
		this.#running = false;
		this.#took = performance.now() - began;
		const again = this.#again;
		this.#again = undefined;
		if (again) this[again]();
	}
}

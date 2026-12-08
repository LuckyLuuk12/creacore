import { toDisposable, type Disposable } from '../lifecycle/disposable';

export type Listener<T> = (value: T) => void;

/**
 * Minimal single-event emitter used by services to expose change events
 * (`onDidChange`). Listener errors are isolated so one faulty subscriber
 * cannot break the emitting service.
 */
export class Emitter<T> {
	#listeners = new Set<Listener<T>>();

	readonly event = (listener: Listener<T>): Disposable => {
		this.#listeners.add(listener);
		return toDisposable(() => this.#listeners.delete(listener));
	};

	fire(value: T): void {
		for (const listener of [...this.#listeners]) {
			try {
				listener(value);
			} catch (error) {
				console.error('Unhandled error in event listener', error);
			}
		}
	}

	get hasListeners(): boolean {
		return this.#listeners.size > 0;
	}

	dispose(): void {
		this.#listeners.clear();
	}
}

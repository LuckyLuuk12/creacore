import { createSubscriber } from 'svelte/reactivity';
import type { Disposable } from '../lifecycle/disposable';

/**
 * Bridges plain-TypeScript services to Svelte reactivity without making the
 * services themselves depend on runes.
 *
 * A service calls `tracker.track()` inside its read accessors and
 * `tracker.notify()` after mutating. Reads that happen inside a Svelte effect
 * or template then re-run on change; reads elsewhere (tests, other services)
 * are unaffected and cost nothing.
 */
export class ChangeTracker {
	#listeners = new Set<() => void>();
	readonly #subscribe = createSubscriber((update) => {
		this.#listeners.add(update);
		return () => this.#listeners.delete(update);
	});

	track(): void {
		this.#subscribe();
	}

	notify(): void {
		for (const listener of [...this.#listeners]) listener();
	}
}

/** Subscribes to an emitter-style event and returns the subscription. */
export type EventSource<T> = (listener: (value: T) => void) => Disposable;

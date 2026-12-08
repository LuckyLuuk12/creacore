import { toDisposable, type Disposable } from '../lifecycle/disposable';

/**
 * Application-wide event map. Systems and modules extend it through
 * declaration merging so that every event has a typed payload:
 *
 * ```ts
 * declare module '#lib/core/events/event-bus.ts' {
 *   interface AppEvents { 'graphics:canvasResized': { width: number; height: number } }
 * }
 * ```
 *
 * The bus is for communication between otherwise independent systems. It is
 * not a replacement for direct calls or shared state.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface AppEvents {}

export type AppEventName = keyof AppEvents & string;

type Handler<T> = (payload: T) => void;

export class EventBus<Events extends object = AppEvents> {
	#handlers = new Map<keyof Events, Set<Handler<never>>>();
	#taps = new Set<(event: keyof Events, payload: unknown) => void>();

	/** Observes every event (diagnostics/logging only; not for application logic). */
	tap(listener: (event: keyof Events, payload: unknown) => void): Disposable {
		this.#taps.add(listener);
		return toDisposable(() => this.#taps.delete(listener));
	}

	on<K extends keyof Events>(event: K, handler: Handler<Events[K]>): Disposable {
		let set = this.#handlers.get(event);
		if (!set) {
			set = new Set();
			this.#handlers.set(event, set);
		}
		set.add(handler as Handler<never>);
		return toDisposable(() => {
			set.delete(handler as Handler<never>);
			if (set.size === 0) this.#handlers.delete(event);
		});
	}

	once<K extends keyof Events>(event: K, handler: Handler<Events[K]>): Disposable {
		const subscription = this.on(event, (payload) => {
			subscription.dispose();
			handler(payload);
		});
		return subscription;
	}

	emit<K extends keyof Events>(event: K, payload: Events[K]): void {
		for (const tap of this.#taps) {
			try {
				tap(event, payload);
			} catch {
				// Diagnostics must never affect delivery.
			}
		}
		const set = this.#handlers.get(event);
		if (!set) return;
		for (const handler of [...set]) {
			try {
				(handler as Handler<Events[K]>)(payload);
			} catch (error) {
				console.error(`Unhandled error in handler for event "${String(event)}"`, error);
			}
		}
	}

	listenerCount(event: keyof Events): number {
		return this.#handlers.get(event)?.size ?? 0;
	}
}

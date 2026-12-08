import { toDisposable, type Disposable } from '../lifecycle/disposable';

/**
 * Typed service identifier. The phantom type parameter lets `get()` return the
 * right type without casts at call sites.
 */
export interface ServiceId<T> {
	readonly id: string;
	/** @internal type carrier, never set at runtime */
	readonly __type?: T;
}

export function createServiceId<T>(id: string): ServiceId<T> {
	return Object.freeze({ id });
}

type Factory<T> = (registry: ServiceRegistry) => T;

interface Entry<T> {
	instance?: T;
	factory?: Factory<T>;
	creating?: boolean;
}

/**
 * Service locator for shared infrastructure. Core services are registered as
 * instances at startup; modules may register lazily-created services whose
 * factory runs on first `get()`, keeping startup cheap.
 */
export class ServiceRegistry {
	#entries = new Map<string, Entry<unknown>>();

	registerInstance<T>(id: ServiceId<T>, instance: T): Disposable {
		this.#assertFree(id);
		this.#entries.set(id.id, { instance });
		return toDisposable(() => this.#entries.delete(id.id));
	}

	registerFactory<T>(id: ServiceId<T>, factory: Factory<T>): Disposable {
		this.#assertFree(id);
		this.#entries.set(id.id, { factory: factory as Factory<unknown> });
		return toDisposable(() => {
			const entry = this.#entries.get(id.id);
			this.#entries.delete(id.id);
			const instance = entry?.instance as Partial<Disposable> | undefined;
			instance?.dispose?.();
		});
	}

	has(id: ServiceId<unknown>): boolean {
		return this.#entries.has(id.id);
	}

	get<T>(id: ServiceId<T>): T {
		const entry = this.#entries.get(id.id) as Entry<T> | undefined;
		if (!entry) throw new Error(`Service "${id.id}" is not registered`);
		if (entry.instance !== undefined) return entry.instance;
		if (!entry.factory) throw new Error(`Service "${id.id}" has no instance or factory`);
		if (entry.creating) throw new Error(`Cyclic dependency while creating service "${id.id}"`);
		entry.creating = true;
		try {
			entry.instance = entry.factory(this);
			return entry.instance;
		} finally {
			entry.creating = false;
		}
	}

	tryGet<T>(id: ServiceId<T>): T | undefined {
		return this.has(id) ? this.get(id) : undefined;
	}

	#assertFree(id: ServiceId<unknown>): void {
		if (this.#entries.has(id.id)) throw new Error(`Service "${id.id}" is already registered`);
	}
}

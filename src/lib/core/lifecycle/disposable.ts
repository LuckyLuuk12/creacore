/**
 * Disposables model ownership of registrations and resources. Every
 * `register*` call in the core returns one, so a module can undo all of its
 * contributions on deactivation by disposing a single store.
 */
export interface Disposable {
	dispose(): void;
}

export function toDisposable(fn: () => void): Disposable {
	let disposed = false;
	return {
		dispose() {
			if (disposed) return;
			disposed = true;
			fn();
		}
	};
}

export const NOOP_DISPOSABLE: Disposable = Object.freeze({ dispose() {} });

/** Collects disposables and disposes them together, in reverse order. */
export class DisposableStore implements Disposable {
	#items: Disposable[] = [];
	#disposed = false;

	get isDisposed(): boolean {
		return this.#disposed;
	}

	add<T extends Disposable>(item: T): T {
		if (this.#disposed) {
			item.dispose();
		} else {
			this.#items.push(item);
		}
		return item;
	}

	dispose(): void {
		if (this.#disposed) return;
		this.#disposed = true;
		const errors: unknown[] = [];
		for (const item of this.#items.reverse()) {
			try {
				item.dispose();
			} catch (error) {
				errors.push(error);
			}
		}
		this.#items = [];
		if (errors.length === 1) throw errors[0];
		if (errors.length > 1) throw new AggregateError(errors, 'Multiple errors while disposing');
	}
}

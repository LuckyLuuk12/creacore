import type { Application } from '#lib/app/application.svelte.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';

/** Where each book was left: chapter, and how far in it (0 to 1). */
export interface Places {
	places: Record<string, [chapter: number, part: number]>;
}

let shared: { app: Application; store: PersistedDocument<Places>; load: Promise<unknown> } | undefined;

/** One store for all open books, so they do not undo each other's places. */
export function placesOf(app: Application): Pick<PersistedDocument<Places>, 'value' | 'update' | 'flush'> & { load(): Promise<unknown> } {
	if (shared?.app !== app) {
		const store = new PersistedDocument<Places>(app.storage, {
			key: 'ebooks',
			version: 1,
			defaults: () => ({ places: {} }),
			onError: (error) => app.log.warn(`Places in books: ${String(error)}`)
		});
		shared = { app, store, load: store.load().catch(() => undefined) };
	}
	const { store, load } = shared;
	return {
		get value() {
			return store.value;
		},
		update: (change) => store.update(change),
		flush: () => store.flush(),
		load: () => load
	};
}

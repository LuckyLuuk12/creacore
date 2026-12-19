import { isMobile } from './platform.ts';

/** Windows narrower than this use the phone layout. */
export const COMPACT_QUERY = '(max-width: 700px)';

/**
 * Whether the phone layout is in use: always on phones and tablets, and in
 * narrow windows elsewhere. One view fills the screen at a time (a side
 * panel or the editors) and the toolbar becomes a tab bar at the bottom.
 */
class CompactLayout {
	active = $state(isMobile);
	#listeners = new Set<(active: boolean) => void>();

	constructor() {
		if (typeof window === 'undefined' || !window.matchMedia) return;
		const query = window.matchMedia(COMPACT_QUERY);
		this.active = isMobile || query.matches;
		query.addEventListener('change', (e) => {
			const next = isMobile || e.matches;
			if (next === this.active) return;
			this.active = next;
			for (const listener of this.#listeners) listener(next);
		});
	}

	onChange(listener: (active: boolean) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}
}

export const compactLayout = new CompactLayout();

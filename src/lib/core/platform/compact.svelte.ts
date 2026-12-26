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
	/** The on-screen keyboard is open, so what is not needed for typing makes room. */
	keyboard = $state(false);
	#listeners = new Set<(active: boolean) => void>();

	constructor() {
		if (typeof window === 'undefined' || !window.matchMedia) return;
		if (isMobile || window.matchMedia('(pointer: coarse)').matches) this.#watchKeyboard();
		const query = window.matchMedia(COMPACT_QUERY);
		this.active = isMobile || query.matches;
		query.addEventListener('change', (e) => {
			const next = isMobile || e.matches;
			if (next === this.active) return;
			this.active = next;
			for (const listener of this.#listeners) listener(next);
		});
	}

	/** There is no event for the keyboard: it is open when a text field has focus and the view is much lower than it was at this width. */
	#watchKeyboard() {
		const tallest = new Map<number, number>();
		const look = () => {
			const width = window.innerWidth;
			const height = window.visualViewport ? window.visualViewport.height * window.visualViewport.scale : window.innerHeight;
			const full = Math.max(tallest.get(width) ?? 0, window.innerHeight, height);
			tallest.set(width, full);
			const field = document.activeElement?.closest('input, textarea, [contenteditable="true"], .cm-content, .monaco-editor');
			this.keyboard = !!field && full - height > 150;
		};
		look();
		window.addEventListener('resize', look);
		window.visualViewport?.addEventListener('resize', look);
		document.addEventListener('focusin', look);
		document.addEventListener('focusout', () => setTimeout(look));
	}

	onChange(listener: (active: boolean) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}
}

export const compactLayout = new CompactLayout();

/**
 * Open state of the title bar's menus (the CreaCore card and the menu bar).
 *
 * - Hovering a title opens its menu after a short pause; moving on to
 *   another title switches at once.
 * - A hovered menu stays open while the pointer is on its title, on the
 *   menu or one of its submenus, or crossing between them: it closes a
 *   moment after the pointer is elsewhere.
 * - Clicking a title pins its menu: it stays open until an item is chosen,
 *   Escape, a click elsewhere, or a second click on the title.
 */
const OPEN_DELAY = 120;
const CLOSE_DELAY = 300;
/** Where the pointer keeps a hovered menu open. */
const INSIDE = '.cc-menu-content, .menubar-area';

export class HoverMenus {
	/** Id of the open menu, '' for none. */
	open = $state('');
	pinned = $state(false);
	#openTimer: ReturnType<typeof setTimeout> | undefined;
	#closeTimer: ReturnType<typeof setTimeout> | undefined;
	/** The title last pressed, and when: the change that follows is that click's. */
	#pressed = { id: '', at: 0, done: 0 };
	#swallowClick = false;

	constructor() {
		$effect(() => {
			if (!this.open || this.pinned) return;
			const onMove = (event: PointerEvent) => {
				const inside = event.target instanceof Element && event.target.closest(INSIDE);
				if (inside) this.#cancelClose();
				else this.#closeTimer ??= setTimeout(() => this.close(), CLOSE_DELAY);
			};
			document.addEventListener('pointermove', onMove);
			return () => {
				document.removeEventListener('pointermove', onMove);
				this.#cancelClose();
			};
		});
	}

	#cancelClose() {
		clearTimeout(this.#closeTimer);
		this.#closeTimer = undefined;
	}

	/** The pointer reached a title. */
	enter(id: string) {
		clearTimeout(this.#openTimer);
		if (this.open === id) return;
		if (this.open) {
			// Another menu is open: follow the pointer at once, pinned or not.
			this.open = id;
			return;
		}
		this.#openTimer = setTimeout(() => {
			if (!this.open) {
				this.open = id;
				this.pinned = false;
			}
		}, OPEN_DELAY);
	}

	/** The pointer left a title before its menu opened. */
	leave() {
		clearTimeout(this.#openTimer);
	}

	/**
	 * Before the menu's own pointer handling (menus open on pointerdown, the
	 * card on click). A press on a menu opened by hovering pins it, and the
	 * menu must not see the press, or it would close.
	 */
	press(id: string, event: Event) {
		clearTimeout(this.#openTimer);
		if (this.open === id && !this.pinned) {
			this.pinned = true;
			this.#swallowClick = true;
			event.stopImmediatePropagation();
			event.preventDefault();
			return;
		}
		this.#pressed = { id, at: performance.now(), done: 0 };
	}

	/** The click that ends a pinning press (the card toggles on click). */
	click(event: Event) {
		if (!this.#swallowClick) return;
		this.#swallowClick = false;
		event.stopImmediatePropagation();
		event.preventDefault();
	}

	/** A change asked for by the menu component (click, Escape, choosing an item, arrow keys). */
	change(id: string, value: string) {
		const pressed = this.#pressed;
		const now = performance.now();
		if (now - pressed.at < 800 && (pressed.id === id || pressed.id === value)) {
			// One press can ask twice in a row (the menu's outside-click check
			// and the title's own toggle): only the first counts.
			if (pressed.done && now - pressed.done < 50) return;
			if (!pressed.done) {
				pressed.done = now;
				if (value) {
					this.open = value;
					this.pinned = true;
				} else this.close();
				return;
			}
		}
		if (value) {
			// Opened from the keyboard: stays until closed, like a click.
			if (!this.open) this.pinned = true;
			this.open = value;
		} else if (this.open === id) this.close();
	}

	close() {
		clearTimeout(this.#openTimer);
		this.#cancelClose();
		this.open = '';
		this.pinned = false;
	}
}

/**
 * Dragging cards with the pointer. The card's picture follows by a transform
 * only, once per frame, so nothing of the board is drawn again on the way.
 * On a touch screen a card is picked up by holding it.
 */
export class CardDrag<T> {
	/** The column under the card. */
	over = $state<string>();
	item = $state.raw<T>();
	#drop: (item: T, column: string) => void;
	#board: () => HTMLElement | undefined;
	/** A click that ends a drag is no click. */
	moved = false;

	constructor(board: () => HTMLElement | undefined, drop: (item: T, column: string) => void) {
		this.#board = board;
		this.#drop = drop;
	}

	start(event: PointerEvent, item: T): void {
		this.moved = false;
		if (event.button !== 0 || (event.target as HTMLElement).closest('input, textarea, a, [data-no-drag]')) return;
		const card = event.currentTarget as HTMLElement;
		const touch = event.pointerType === 'touch';
		const from = { x: event.clientX, y: event.clientY };
		const box = card.getBoundingClientRect();
		let at = from;
		let ghost: HTMLElement | undefined;
		let frame = 0;

		const lift = () => {
			this.moved = true;
			this.item = item;
			ghost = card.cloneNode(true) as HTMLElement;
			ghost.removeAttribute('id');
			ghost.setAttribute('aria-hidden', 'true');
			Object.assign(ghost.style, { position: 'fixed', left: '0', top: '0', width: `${box.width}px`, margin: '0', pointerEvents: 'none', zIndex: '1000', willChange: 'transform', boxShadow: 'var(--cc-shadow)', cursor: 'grabbing', contentVisibility: 'visible' });
			// Beside the board, where the styles of the cards still hold.
			this.#board()?.append(ghost);
			document.documentElement.style.cursor = 'grabbing';
			getSelection()?.removeAllRanges();
			frame = requestAnimationFrame(draw);
		};
		const draw = () => {
			frame = requestAnimationFrame(draw);
			if (!ghost) return;
			ghost.style.transform = `translate3d(${box.left + at.x - from.x}px, ${box.top + at.y - from.y}px, 0) rotate(1.5deg)`;
			const board = this.#board();
			const edge = board?.getBoundingClientRect();
			if (board && edge) {
				if (at.x < edge.left + 40) board.scrollLeft -= 12;
				else if (at.x > edge.right - 40) board.scrollLeft += 12;
			}
			const column = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-column]')?.dataset.column;
			if (column !== this.over) this.over = column;
		};
		const hold = touch ? setTimeout(lift, 280) : undefined;
		const move = (e: PointerEvent) => {
			if (e.pointerId !== event.pointerId) return;
			at = { x: e.clientX, y: e.clientY };
			if (ghost) return;
			const far = Math.hypot(at.x - from.x, at.y - from.y);
			if (touch && far > 8) end();
			else if (!touch && far > 5) lift();
		};
		const up = (e: PointerEvent) => {
			if (e.pointerId !== event.pointerId) return;
			// Where it is now, also when no frame was drawn since.
			const column = ghost && document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-column]')?.dataset.column;
			end();
			if (column !== undefined) this.#drop(item, column);
		};
		const cancel = () => end();
		const key = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || !ghost) return;
			e.preventDefault();
			e.stopPropagation();
			end();
		};
		// The page must not scroll along with a card that is held.
		const still = (e: TouchEvent) => ghost && e.preventDefault();
		const end = () => {
			clearTimeout(hold);
			cancelAnimationFrame(frame);
			ghost?.remove();
			ghost = undefined;
			this.item = undefined;
			this.over = undefined;
			document.documentElement.style.cursor = '';
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', cancel);
			window.removeEventListener('blur', cancel);
			window.removeEventListener('keydown', key, true);
			window.removeEventListener('touchmove', still);
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
		window.addEventListener('pointercancel', cancel);
		window.addEventListener('blur', cancel);
		window.addEventListener('keydown', key, true);
		window.addEventListener('touchmove', still, { passive: false });
	}
}

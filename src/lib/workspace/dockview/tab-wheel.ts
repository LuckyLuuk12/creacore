import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';

/**
 * Lets the vertical mouse wheel scroll a dockview's tab strips sideways,
 * since their scrollbars are hidden. Shift+wheel and trackpads already
 * scroll horizontally and are left alone.
 */
export function wheelScrollsTabs(host: HTMLElement): Disposable {
	const onWheel = (event: WheelEvent) => {
		if (event.defaultPrevented || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
		const strip = (event.target as Element | null)?.closest?.('.dv-tabs-container');
		if (!(strip instanceof HTMLElement) || !host.contains(strip)) return;
		if (strip.scrollWidth <= strip.clientWidth) return;
		event.preventDefault();
		const step = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
		strip.scrollLeft += step;
	};
	host.addEventListener('wheel', onWheel, { passive: false });
	return toDisposable(() => host.removeEventListener('wheel', onWheel));
}

import { toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';

/**
 * Lets the vertical mouse wheel scroll a dockview's tab strips sideways,
 * since their scrollbars are hidden. Shift+wheel and trackpads already
 * scroll horizontally and are left alone. The middle button always closes
 * the tab under it; without this the browser starts its scrolling mode when
 * there are more tabs than fit.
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
	const inStrip = (event: MouseEvent) => event.button === 1 && !!(event.target as Element | null)?.closest?.('.dv-tabs-and-actions-container');
	const onDown = (event: MouseEvent) => {
		if (inStrip(event)) event.preventDefault();
	};
	const onAuxClick = (event: MouseEvent) => {
		if (!inStrip(event) || event.defaultPrevented) return;
		event.preventDefault();
		(event.target as Element).closest('.dv-tab')?.querySelector<HTMLElement>('.close, .dv-default-tab-action')?.click();
	};
	host.addEventListener('wheel', onWheel, { passive: false });
	host.addEventListener('mousedown', onDown, true);
	host.addEventListener('auxclick', onAuxClick);
	return toDisposable(() => {
		host.removeEventListener('wheel', onWheel);
		host.removeEventListener('mousedown', onDown, true);
		host.removeEventListener('auxclick', onAuxClick);
	});
}

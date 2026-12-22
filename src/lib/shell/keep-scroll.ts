import type { Attachment } from 'svelte/attachments';

/**
 * Keeps where a list was scrolled to while its panel is away. Browsers put
 * an element that left the page back at the top without saying so; a list
 * that draws only the rows in view would go on drawing them further down,
 * under an empty space.
 */
export const keepScroll: Attachment<HTMLElement> = (node) => {
	let top = node.scrollTop;
	let left = node.scrollLeft;
	let away = false;
	const save = () => {
		if (away || !node.clientHeight) return;
		top = node.scrollTop;
		left = node.scrollLeft;
	};
	const observer = new ResizeObserver(() => {
		if (!node.clientHeight) return void (away = true);
		if (!away) return;
		away = false;
		node.scrollTo({ top, left, behavior: 'instant' });
		// The list also hears of it when it could not go back as far, or did not move.
		node.dispatchEvent(new Event('scroll'));
	});
	node.addEventListener('scroll', save, { passive: true });
	observer.observe(node);
	return () => {
		observer.disconnect();
		node.removeEventListener('scroll', save);
	};
};

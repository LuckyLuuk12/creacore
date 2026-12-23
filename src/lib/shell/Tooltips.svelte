<script lang="ts">
	import { tick } from 'svelte';
	import { getApp } from '#lib/app/app-context.ts';

	/**
	 * The app's tooltips. Anything with a `title` gets one: while the pointer
	 * is on it the attribute is emptied, so the browser's own slow tooltip
	 * stays away, and this one shows instead. Buttons without text show it
	 * almost at once, since the tooltip is how one reads them; things that
	 * already show text wait a little. Going from one button to the next
	 * moves the tooltip along.
	 */
	const app = getApp();

	/** How much longer things with text of their own take. */
	const CONTROL_EXTRA = 220;
	const TEXT_EXTRA = 420;
	/** After one was seen the next shows right away for this long. */
	const WARM = 350;
	const GAP = 6;

	let box = $state<HTMLDivElement>();
	let text = $state('');
	let keys = $state('');
	let open = $state(false);
	/** Moves from where the last one was, instead of appearing. */
	let gliding = $state(false);
	let side = $state<'bottom' | 'top' | 'right' | 'left'>('bottom');
	let at = $state({ x: 0, y: 0 });

	let current: HTMLElement | SVGElement | undefined;
	let named = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let watch: ReturnType<typeof setInterval> | undefined;
	let closedAt = -Infinity;

	/** The app changed the title while it is emptied, for example "Copied". */
	const changes = new MutationObserver(() => {
		if (!current?.getAttribute('title')) return;
		take(current);
		if (open) void show();
	});

	function take(element: HTMLElement | SVGElement) {
		const title = element.getAttribute('title') ?? '';
		element.setAttribute('data-cc-title', title);
		element.setAttribute('title', '');
		const shortcut = element.getAttribute('data-shortcut');
		keys = shortcut ?? '';
		text = shortcut && title.endsWith(` (${shortcut})`) ? title.slice(0, -shortcut.length - 3) : title;
	}

	function enter(element: HTMLElement | SVGElement, focus = false) {
		if (!element.getAttribute('title')?.trim()) return;
		current = element;
		take(element);
		// Screen readers keep the name of buttons that had only a title.
		if (!element.hasAttribute('aria-label') && !element.textContent?.trim()) {
			element.setAttribute('aria-label', text);
			named = true;
		}
		changes.observe(element, { attributes: true, attributeFilter: ['title'] });
		const control = element.matches('button, a, input, select, summary, label, [role=button]') && element.getBoundingClientRect().width < 280;
		const warm = open || performance.now() - closedAt < WARM;
		const wordless = control && !element.textContent?.trim();
		const extra = wordless ? 0 : control ? CONTROL_EXTRA : TEXT_EXTRA;
		clearTimeout(timer);
		timer = setTimeout(show, warm && control ? 0 : app.settings.get('workbench.tooltipDelay') + extra + (focus ? CONTROL_EXTRA : 0));
	}

	function leave() {
		clearTimeout(timer);
		if (!current) return;
		changes.disconnect();
		if (!current.getAttribute('title')) current.setAttribute('title', current.getAttribute('data-cc-title') ?? '');
		current.removeAttribute('data-cc-title');
		if (named) current.removeAttribute('aria-label');
		named = false;
		current = undefined;
	}

	function close() {
		clearTimeout(timer);
		clearInterval(watch);
		if (!open) return;
		open = false;
		closedAt = performance.now();
	}

	async function show() {
		const element = current;
		if (!element?.isConnected || !box) return;
		// In the top layer, so also above open dialogs.
		if (!box.matches(':popover-open')) box.showPopover?.();
		await tick();
		if (current !== element) return;
		const target = element.getBoundingClientRect();
		const own = { width: box.offsetWidth, height: box.offsetHeight };
		const strip = element.closest('.toolbar.vertical');
		if (strip) side = target.left > innerWidth / 2 ? 'left' : 'right';
		else side = target.bottom + GAP + own.height > innerHeight - 4 ? 'top' : 'bottom';
		const x = side === 'right' ? target.right + GAP : side === 'left' ? target.left - GAP - own.width : target.left + target.width / 2 - own.width / 2;
		const y = side === 'bottom' ? target.bottom + GAP : side === 'top' ? target.top - GAP - own.height : target.top + target.height / 2 - own.height / 2;
		gliding = open;
		at = { x: Math.round(Math.max(4, Math.min(innerWidth - own.width - 4, x))), y: Math.round(Math.max(4, Math.min(innerHeight - own.height - 4, y))) };
		open = true;
		clearInterval(watch);
		watch = setInterval(() => {
			if (current?.isConnected) return;
			leave();
			close();
		}, 200);
	}

	function onover(event: PointerEvent) {
		if (event.pointerType === 'touch') return;
		const element = (event.target as Element | null)?.closest?.<HTMLElement | SVGElement>('[title]') ?? undefined;
		if (element === current && element) return;
		leave();
		if (element) enter(element);
		if (!current) close();
	}

	function onfocus(event: FocusEvent) {
		const element = event.target as HTMLElement | null;
		if (!element?.matches?.('[title]:focus-visible') || element === current || element.matches('input, textarea, select')) return;
		leave();
		enter(element, true);
	}

	function away() {
		leave();
		close();
	}

	/** Later: focus also goes when Svelte takes the element away, and state cannot change during that. */
	function blurred() {
		const element = current;
		queueMicrotask(() => current === element && away());
	}

	$effect(() => {
		const options = { capture: true, passive: true };
		const listeners: [EventTarget, string, (event: never) => void][] = [
			[document, 'pointerover', onover],
			[document, 'focusin', onfocus],
			[document, 'focusout', blurred],
			// A press says the button was found; it stays closed until the pointer comes back.
			[document, 'pointerdown', close],
			[document, 'keydown', close],
			[document, 'wheel', close],
			[document, 'dragstart', close],
			[document.documentElement, 'pointerleave', away],
			// Captured, the blur of every element comes by here as well.
			[window, 'blur', (event: FocusEvent) => event.target === window && away()]
		];
		for (const [target, type, listener] of listeners) target.addEventListener(type, listener as EventListener, type === 'pointerleave' ? { passive: true } : options);
		return () => {
			for (const [target, type, listener] of listeners) target.removeEventListener(type, listener as EventListener, { capture: type !== 'pointerleave' });
			away();
		};
	});
</script>

<div bind:this={box} popover="manual" class="tip {side}" class:open class:gliding role="tooltip" aria-hidden={!open} style:translate="{at.x}px {at.y}px">
	<span class="text">{text}</span>{#if keys}<kbd>{keys}</kbd>{/if}
</div>

<style>
	.tip {
		position: fixed;
		inset: 0 auto auto 0;
		margin: 0;
		max-width: min(360px, calc(100vw - 8px));
		padding: 4px 8px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-md);
		background: var(--cc-bg-elevated);
		color: var(--cc-fg);
		box-shadow: var(--cc-shadow);
		font-size: var(--cc-font-size-sm);
		line-height: 1.35;
		pointer-events: none;
		z-index: 100001;
		opacity: 0;
		transform: var(--from);
		transition:
			opacity 90ms ease-out,
			transform 120ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}

	.tip:popover-open {
		display: flex;
		align-items: baseline;
		gap: 8px;
	}

	.bottom {
		--from: translateY(-4px);
	}
	.top {
		--from: translateY(4px);
	}
	.right {
		--from: translateX(-4px);
	}
	.left {
		--from: translateX(4px);
	}

	.open {
		opacity: 1;
		transform: none;
	}

	.gliding {
		transition:
			opacity 90ms ease-out,
			transform 120ms ease-out,
			translate 130ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}

	.text {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 10;
		line-clamp: 10;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}

	kbd {
		flex: none;
		padding: 0 4px;
		border: var(--cc-border-width) solid var(--cc-border-strong);
		border-radius: var(--cc-radius-sm);
		color: var(--cc-fg-muted);
		font-family: inherit;
		font-size: var(--cc-font-size-xs);
	}

	@media (prefers-reduced-motion: reduce) {
		.tip,
		.gliding {
			transform: none;
			transition: opacity 60ms linear;
		}
	}
</style>

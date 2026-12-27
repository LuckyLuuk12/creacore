import type { Component } from 'svelte';
import { ChangeTracker } from '../events/reactive';
import { toDisposable, type Disposable } from '../lifecycle/disposable';

export interface StatusBarItem {
	id: string;
	/** Name shown in the status bar's customization menu. */
	name?: string;
	alignment: 'left' | 'right';
	/** Higher priority items are placed further left within their side. */
	priority: number;
	/**
	 * Text getter. It is evaluated in a reactive context, so reading reactive
	 * service state here keeps the item up to date automatically.
	 */
	text: () => string;
	tooltip?: () => string;
	icon?: Component;
	command?: string;
	/** Runs instead of a command, for what the command registry does not know. */
	run?: () => unknown;
	args?: unknown[];
	when?: string;
}

export class StatusBarRegistry {
	#items: StatusBarItem[] = [];
	#tracker = new ChangeTracker();

	register(item: StatusBarItem): Disposable {
		this.#items = [...this.#items, item];
		this.#tracker.notify();
		return toDisposable(() => {
			this.#items = this.#items.filter((i) => i !== item);
			this.#tracker.notify();
		});
	}

	items(alignment: 'left' | 'right'): StatusBarItem[] {
		this.#tracker.track();
		return this.#items.filter((i) => i.alignment === alignment).sort((a, b) => b.priority - a.priority);
	}
}

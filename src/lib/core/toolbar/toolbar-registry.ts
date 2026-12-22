import type { Component } from 'svelte';
import { ChangeTracker } from '../events/reactive';
import { toDisposable, type Disposable } from '../lifecycle/disposable';

export const ToolbarZones = {
	start: 'toolbar.start',
	center: 'toolbar.center',
	end: 'toolbar.end'
} as const;

/**
 * An item of the global toolbar. Either a command button (`command`) or a
 * custom widget (`component`, rendered without props; it reads services from
 * the app context).
 */
export interface ToolbarItem {
	id: string;
	/** Name shown in the toolbar's customization menu. */
	label: string;
	/** Default zone, one of {@link ToolbarZones} or another registered toolbar zone. */
	zone: string;
	/** Default position within the zone (ascending). */
	order: number;
	command?: string;
	args?: unknown[];
	/** Overrides the command's icon. */
	icon?: Component;
	component?: Component;
	when?: string;
	/** When-expression that shows a command button as pressed, e.g. `panelOpen.terminal.panel`. */
	toggled?: string;
	/** Not shown until the user turns it on in the toolbar's context menu. */
	hiddenByDefault?: boolean;
	/** When-expression that says whether there is anything to use it for, such as `folderHas.media`; otherwise it is left out. */
	needs?: string;
	/** Said of a button that is left out, such as "no media in this folder". */
	needsText?: string;
	/** Of use only in some folders: stands after the other buttons, with a space between. */
	situational?: boolean;
	/** Kept in the phone's simple mode (`simpleMode`), which shows only these. */
	simple?: boolean;
	owner?: string;
}

export class ToolbarRegistry {
	#items: ToolbarItem[] = [];
	#tracker = new ChangeTracker();

	register(item: ToolbarItem): Disposable {
		if (!item.command && !item.component) throw new Error(`Toolbar item "${item.id}" needs a command or a component`);
		if (this.#items.some((i) => i.id === item.id)) throw new Error(`Toolbar item "${item.id}" is already registered`);
		this.#items = [...this.#items, item];
		this.#tracker.notify();
		return toDisposable(() => {
			this.#items = this.#items.filter((i) => i !== item);
			this.#tracker.notify();
		});
	}

	/** All items in default order. */
	items(): ToolbarItem[] {
		this.#tracker.track();
		return [...this.#items].sort((a, b) => a.order - b.order);
	}
}

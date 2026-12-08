import { Emitter } from '../events/emitter';
import { ChangeTracker } from '../events/reactive';
import { toDisposable, type Disposable } from '../lifecycle/disposable';

/**
 * Well-known menu locations. Top-level menubar menus are themselves
 * registered with `registerMenu`; other ids name context menus.
 */
export const MenuIds = {
	menubar: 'menubar',
	editorTabContext: 'editor/tab/context',
	panelTabContext: 'panel/tab/context'
} as const;

export interface MenuDefinition {
	/** e.g. `file`, `edit`, `view`. Items reference it as their `menu`. */
	id: string;
	title: string;
	order: number;
	/** Parent menu; `menubar` for top-level menus. */
	parent?: string;
}

export interface MenuItem {
	menu: string;
	command: string;
	/** Overrides the command title. */
	title?: string;
	/** Items are grouped (separated) by group, groups sorted by name. */
	group?: string;
	order?: number;
	when?: string;
	/** When-expression rendering the item as a checked toggle. */
	toggled?: string;
	args?: unknown[];
}

export interface SubmenuItem {
	menu: string;
	submenu: string;
	title: string;
	group?: string;
	order?: number;
	when?: string;
}

export type MenuEntry = MenuItem | SubmenuItem;

export function isSubmenu(entry: MenuEntry): entry is SubmenuItem {
	return 'submenu' in entry;
}

/** Menus are declarative: items point at commands, never at handlers. */
export class MenuRegistry {
	#menus = new Map<string, MenuDefinition>();
	#items: MenuEntry[] = [];
	#tracker = new ChangeTracker();
	#onDidChange = new Emitter<void>();

	readonly onDidChange = this.#onDidChange.event;

	registerMenu(menu: MenuDefinition): Disposable {
		if (this.#menus.has(menu.id)) throw new Error(`Menu "${menu.id}" is already registered`);
		this.#menus.set(menu.id, menu);
		this.#changed();
		return toDisposable(() => {
			this.#menus.delete(menu.id);
			this.#changed();
		});
	}

	registerItems(items: readonly MenuEntry[]): Disposable {
		this.#items = [...this.#items, ...items];
		this.#changed();
		return toDisposable(() => {
			this.#items = this.#items.filter((i) => !items.includes(i));
			this.#changed();
		});
	}

	/** Top-level menus of a parent (default: the menubar), sorted. */
	menus(parent: string = MenuIds.menubar): MenuDefinition[] {
		this.#tracker.track();
		return [...this.#menus.values()]
			.filter((m) => (m.parent ?? MenuIds.menubar) === parent)
			.sort((a, b) => a.order - b.order);
	}

	menu(id: string): MenuDefinition | undefined {
		return this.#menus.get(id);
	}

	/** Items of a menu, grouped and sorted. Visibility (`when`) is evaluated by the renderer. */
	groupedItems(menu: string): MenuEntry[][] {
		this.#tracker.track();
		const groups = new Map<string, MenuEntry[]>();
		for (const item of this.#items) {
			if (item.menu !== menu) continue;
			const group = item.group ?? 'z_default';
			if (!groups.has(group)) groups.set(group, []);
			groups.get(group)!.push(item);
		}
		return [...groups.entries()]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([, items]) => items.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
	}

	#changed(): void {
		this.#tracker.notify();
		this.#onDidChange.fire();
	}
}

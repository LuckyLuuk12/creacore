import { ChangeTracker } from '../events/reactive';
import { Emitter } from '../events/emitter';
import { toDisposable, type Disposable } from '../lifecycle/disposable';
import { PersistedDocument } from '../persistence/persisted-document';
import type { StateStorage } from '../persistence/state-storage';

/**
 * A zone is one place inside a container where items can live, for example
 * the right half of the status bar. Zones with the same `group` form one
 * container: items can be dragged between them, and the container's context
 * menu lists all of them.
 */
export interface ZoneDescriptor {
	id: string;
	label: string;
	group: string;
	/** Axis the items flow along; used for drop position and "move" labels. */
	orientation?: 'horizontal' | 'vertical';
}

/** Anything that can be shown in a zone. Ids are global across all zones. */
export interface CustomizableItem {
	id: string;
	label: string;
	/** Zone the item appears in until the user moves it. */
	zone: string;
	/** Items with `locked` can be reordered but not hidden (e.g. the last way back to a menu). */
	locked?: boolean;
	/** Hidden until the user shows it (from the container's context menu). */
	hiddenByDefault?: boolean;
	/** Why there is no use for it now, such as "no media in this folder": left out, unless the user always wants it. */
	unused?: string;
	/** An empty space the user put in, instead of a button. */
	space?: Space;
}

/** An empty space between buttons. */
export interface Space {
	/** Pixels along the container. */
	size: number;
	/** With a line through the middle. */
	line: boolean;
}

export const SPACE_SIZES = { min: 4, max: 600 };

export interface ZoneArrangement<T extends CustomizableItem> {
	zone: ZoneDescriptor;
	visible: T[];
	hidden: T[];
	/** Not hidden by the user, but without use now. */
	unused: T[];
}

/** How an icon button is shown. */
export type ButtonDisplay = 'icon' | 'both' | 'text';

interface CustomizationData {
	/** User order per zone. Lists may contain ids of items that are not registered right now. */
	zones: Record<string, string[]>;
	hidden: string[];
	/** Items hidden by default that the user showed. */
	shown: string[];
	/** Buttons not shown as just their icon. */
	display: Record<string, ButtonDisplay>;
	/** Shown also when there is no use for them. */
	always: string[];
	/** Empty spaces by id, with the group they are in. */
	spaces: Record<string, Space & { group: string }>;
}

const VERSION = 1;
const clampSpace = (size: number) => Math.round(Math.min(SPACE_SIZES.max, Math.max(SPACE_SIZES.min, size)));

/**
 * Stores how the user arranged the shell's containers (toolbar, status bar,
 * menubar, ...): item order, which zone an item lives in, and hidden items.
 *
 * Containers keep their own item registries; they pass their current items
 * through {@link arrange} to apply the user's customization. Unknown ids are
 * kept, so items of a module that is temporarily unavailable keep their place.
 */
export class CustomizationService implements Disposable {
	#zones = new Map<string, ZoneDescriptor>();
	#store: PersistedDocument<CustomizationData>;
	#tracker = new ChangeTracker();
	#onDidChange = new Emitter<void>();
	/** Last arranged order of every zone (visible and hidden ids). */
	#lastOrder = new Map<string, string[]>();
	#labels = new Map<string, string>();
	/** Items left out of the last arrangement because there is no use for them. */
	#unused = new Set<string>();
	/** Items registered as hidden by default. */
	#hiddenByDefault = new Set<string>();
	#builtinSpaces = new Map<string, Space & { group: string }>();
	/**
	 * Hideable buttons and controls of containers without zones (an editor's
	 * tool strip, a panel's toolbar), by group: label and how many copies are
	 * mounted. Groups remember every id seen, so Reset covers unmounted ones.
	 */
	#hideables = new Map<string, Map<string, { label: string; count: number }>>();

	/** Mounted icon buttons per item. */
	#buttons = new Map<string, number>();

	readonly onDidChange = this.#onDidChange.event;

	constructor(storage: StateStorage, onError?: (error: unknown, phase: 'load' | 'save') => void) {
		this.#store = new PersistedDocument<CustomizationData>(storage, {
			key: 'customization',
			version: VERSION,
			defaults: () => ({ zones: {}, hidden: [], shown: [], display: {}, always: [], spaces: {} }),
			validate: (raw) => {
				const d = (raw ?? {}) as Partial<CustomizationData>;
				const zones: Record<string, string[]> = {};
				if (d.zones && typeof d.zones === 'object') {
					for (const [zone, ids] of Object.entries(d.zones)) {
						if (Array.isArray(ids)) zones[zone] = ids.filter((id): id is string => typeof id === 'string');
					}
				}
				const ids = (list: unknown) => (Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
				const display = Object.fromEntries(Object.entries(d.display ?? {}).filter(([, v]) => v === 'both' || v === 'text'));
				const spaces = Object.fromEntries(
					Object.entries(d.spaces ?? {})
						.filter(([, s]) => typeof s?.group === 'string' && Number.isFinite(s.size))
						.map(([id, s]) => [id, { group: s.group, size: clampSpace(s.size), line: s.line === true }])
				);
				return { zones, hidden: ids(d.hidden), shown: ids(d.shown), display, always: ids(d.always), spaces };
			},
			onError
		});
	}

	async load(): Promise<void> {
		await this.#store.load();
		this.#tracker.notify();
	}

	flush(): Promise<void> {
		return this.#store.flush();
	}

	registerZone(zone: ZoneDescriptor): Disposable {
		this.#zones.set(zone.id, zone);
		this.#tracker.notify();
		return toDisposable(() => {
			this.#zones.delete(zone.id);
			this.#tracker.notify();
		});
	}

	zone(id: string): ZoneDescriptor | undefined {
		return this.#zones.get(id);
	}

	zonesOf(group: string): ZoneDescriptor[] {
		this.#tracker.track();
		return [...this.#zones.values()].filter((z) => z.group === group);
	}

	/**
	 * Applies the user's customization to `items` (given in default order)
	 * and returns them per zone of `group`.
	 */
	arrange<T extends CustomizableItem>(group: string, items: readonly T[]): ZoneArrangement<T>[] {
		this.#tracker.track();
		const zones = this.zonesOf(group);
		const data = this.#store.value;
		const zoneIds = new Set(zones.map((z) => z.id));
		const placedIn = new Map<string, string>();
		for (const zone of zones) for (const id of data.zones[zone.id] ?? []) placedIn.set(id, zone.id);
		for (const item of items) if (item.hiddenByDefault) this.#hiddenByDefault.add(item.id);
		const hidden = this.#hiddenIds();

		return zones.map((zone) => {
			const members = items.filter((item) => {
				const placed = placedIn.get(item.id);
				return (placed ?? (zoneIds.has(item.zone) ? item.zone : zones[0]?.id)) === zone.id;
			});
			const custom = data.zones[zone.id];
			let ordered = members;
			if (custom) {
				const rank = new Map(custom.map((id, i) => [id, i]));
				// Items the user never placed keep their default position relative to the end.
				ordered = [...members].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
			}
			this.#lastOrder.set(zone.id, ordered.map((i) => i.id));
			for (const item of ordered) this.#labels.set(item.id, item.label);
			const unused = (i: T) => !!i.unused && !i.locked && !data.always.includes(i.id);
			for (const item of ordered) {
				if (unused(item)) this.#unused.add(item.id);
				else this.#unused.delete(item.id);
			}
			const visible = ordered.filter((i) => i.locked || (!hidden.has(i.id) && !unused(i)));
			const buttons = visible.map((i) => !i.space);
			return {
				zone,
				visible: visible.filter((i, at) => !this.#builtinSpaces.has(i.id) || (buttons.lastIndexOf(true) > at && buttons.indexOf(true) < at && buttons.includes(true))),
				unused: ordered.filter((i) => !hidden.has(i.id) && unused(i)),
				hidden: ordered.filter((i) => !i.locked && hidden.has(i.id))
			};
		});
	}

	/** Whether the item is shown also when there is no use for it. */
	isAlways(itemId: string): boolean {
		this.#tracker.track();
		return this.#store.value.always.includes(itemId);
	}

	setAlways(itemId: string, always: boolean): void {
		if (always === this.isAlways(itemId)) return;
		this.#update((data) => {
			data.always = always ? [...data.always, itemId] : data.always.filter((id) => id !== itemId);
		});
	}

	/**
	 * A space that is there by default, to arrange with a container's items.
	 * It shows only while there is something on both sides of it, and can be
	 * sized, moved and removed like one the user put in.
	 */
	builtinSpace(id: string, group: string, zone: string, size: number): CustomizableItem {
		this.#tracker.track();
		this.#builtinSpaces.set(id, { group, size, line: false });
		const { size: now, line } = this.#store.value.spaces[id] ?? { size, line: false };
		return { id, label: 'Space', zone, space: { size: now, line } };
	}

	/** The empty spaces of a container, to arrange with its items. */
	spacesOf(group: string): CustomizableItem[] {
		this.#tracker.track();
		const zone = this.zonesOf(group)[0]?.id;
		if (!zone) return [];
		return Object.entries(this.#store.value.spaces)
			.filter(([id, s]) => s.group === group && !this.#builtinSpaces.has(id))
			.map(([id, { size, line }]) => ({ id, label: line ? 'Space with a line' : 'Space', zone, space: { size, line } }));
	}

	/** Puts an empty space in a zone, before `beforeId` or at the end. Returns its id. */
	addSpace(zoneId: string, beforeId?: string, space: Space = { size: 16, line: false }): string | undefined {
		const zone = this.#zones.get(zoneId);
		if (!zone) return undefined;
		const taken = this.#store.value.spaces;
		let n = 1;
		while (taken[`space.${n}`]) n++;
		const id = `space.${n}`;
		this.#update((data) => {
			data.spaces = { ...data.spaces, [id]: { group: zone.group, size: clampSpace(space.size), line: space.line } };
		});
		this.move(id, zoneId, beforeId);
		return id;
	}

	changeSpace(id: string, changes: Partial<Space>): void {
		const space = this.#store.value.spaces[id] ?? this.#builtinSpaces.get(id);
		if (!space) return;
		const next = { ...space, ...changes };
		next.size = clampSpace(next.size);
		this.#update((data) => {
			data.spaces = { ...data.spaces, [id]: next };
		});
	}

	removeSpace(id: string): void {
		if (this.#builtinSpaces.has(id)) this.setHidden(id, true);
		this.#update((data) => {
			data.spaces = Object.fromEntries(Object.entries(data.spaces).filter(([s]) => s !== id));
			for (const [zone, ids] of Object.entries(data.zones)) if (ids.includes(id)) data.zones[zone] = ids.filter((i) => i !== id);
		});
	}

	/** Hidden by the user, or hidden by default and not shown by the user. */
	#hiddenIds(): Set<string> {
		const { hidden, shown } = this.#store.value;
		const ids = new Set(hidden);
		for (const id of this.#hiddenByDefault) if (!shown.includes(id)) ids.add(id);
		return ids;
	}

	/** `hiddenByDefault` answers correctly before the item is registered. */
	isHidden(itemId: string, hiddenByDefault = false): boolean {
		this.#tracker.track();
		if (hiddenByDefault && !this.#store.value.shown.includes(itemId)) return true;
		return this.#hiddenIds().has(itemId);
	}

	setHidden(itemId: string, hidden: boolean): void {
		if (hidden === this.#hiddenIds().has(itemId)) return;
		this.#update((data) => {
			data.hidden = data.hidden.filter((id) => id !== itemId);
			data.shown = data.shown.filter((id) => id !== itemId);
			if (this.#hiddenByDefault.has(itemId)) {
				if (!hidden) data.shown.push(itemId);
			} else if (hidden) data.hidden.push(itemId);
		});
	}

	/**
	 * Registers a hideable control of `group` while it is mounted. Its
	 * hidden state is stored like any other item's.
	 */
	registerHideable(group: string, item: { id: string; label: string; hiddenByDefault?: boolean }): Disposable {
		let items = this.#hideables.get(group);
		if (!items) this.#hideables.set(group, (items = new Map()));
		const entry = items.get(item.id) ?? { label: item.label, count: 0 };
		entry.label = item.label;
		entry.count++;
		items.set(item.id, entry);
		if (item.hiddenByDefault) this.#hiddenByDefault.add(item.id);
		this.#labels.set(item.id, item.label);
		this.#tracker.notify();
		return toDisposable(() => {
			entry.count = Math.max(0, entry.count - 1);
			this.#tracker.notify();
		});
	}

	/** Mounted hideable controls of a group, in registration order. */
	hideablesOf(group: string): { id: string; label: string; hidden: boolean }[] {
		this.#tracker.track();
		const hidden = this.#hiddenIds();
		return [...(this.#hideables.get(group) ?? new Map<string, { label: string; count: number }>())]
			.filter(([, e]) => e.count > 0)
			.map(([id, e]) => ({ id, label: e.label, hidden: hidden.has(id) }));
	}

	/** Notes that item `id` has an icon button while it is mounted, so its style can be chosen. */
	registerButton(id: string): Disposable {
		this.#buttons.set(id, (this.#buttons.get(id) ?? 0) + 1);
		this.#tracker.notify();
		return toDisposable(() => {
			this.#buttons.set(id, this.#buttons.get(id)! - 1);
			this.#tracker.notify();
		});
	}

	hasButton(id: string): boolean {
		this.#tracker.track();
		return (this.#buttons.get(id) ?? 0) > 0;
	}

	displayOf(id: string): ButtonDisplay {
		this.#tracker.track();
		return this.#store.value.display[id] ?? 'icon';
	}

	setDisplay(ids: readonly string[], display: ButtonDisplay): void {
		this.#update((data) => {
			data.display = { ...data.display };
			for (const id of ids) {
				if (display === 'icon') delete data.display[id];
				else data.display[id] = display;
			}
		});
	}

	/** Shows every control of a hideable group again (hidden-by-default ones stay hidden), as icons. */
	resetHideables(group: string): void {
		const ids = new Set(this.#hideables.get(group)?.keys() ?? []);
		this.#update((data) => {
			data.hidden = data.hidden.filter((id) => !ids.has(id));
			data.shown = data.shown.filter((id) => !ids.has(id));
			data.display = Object.fromEntries(Object.entries(data.display).filter(([id]) => !ids.has(id)));
		});
	}

	hideablesCustomized(group: string): boolean {
		this.#tracker.track();
		const ids = this.#hideables.get(group);
		const { hidden, shown, display } = this.#store.value;
		return !!ids && [...hidden, ...shown, ...Object.keys(display)].some((id) => ids.has(id));
	}

	/**
	 * Moves an item into `zoneId`, before `beforeId` (or to the end). Works
	 * for reordering within a zone as well as moving between zones.
	 */
	move(itemId: string, zoneId: string, beforeId?: string): void {
		if (!this.#zones.has(zoneId) || itemId === beforeId) return;
		const order = (this.#lastOrder.get(zoneId) ?? []).filter((id) => id !== itemId);
		const index = beforeId ? order.indexOf(beforeId) : -1;
		order.splice(index < 0 ? order.length : index, 0, itemId);
		// Items that are not registered now (a module that is off) keep their place after the one before them.
		const stored = (this.#store.value.zones[zoneId] ?? []).filter((id) => id !== itemId);
		stored.forEach((id, i) => {
			if (!order.includes(id)) order.splice(order.indexOf(stored[i - 1] ?? '') + 1, 0, id);
		});
		this.#update((data) => {
			for (const [zone, ids] of Object.entries(data.zones)) {
				if (zone !== zoneId && ids.includes(itemId)) data.zones[zone] = ids.filter((id) => id !== itemId);
			}
			data.zones[zoneId] = order;
		});
	}

	/** Moves an item one step towards the start (-1) or end (+1) of its zone. */
	moveBy(itemId: string, zoneId: string, delta: -1 | 1): void {
		const order = this.#lastOrder.get(zoneId) ?? [];
		const hidden = this.#hiddenIds();
		const visible = order.filter((id) => !hidden.has(id) && !this.#unused.has(id));
		const index = visible.indexOf(itemId);
		const target = index + delta;
		if (index < 0 || target < 0 || target >= visible.length) return;
		// Place before the visible neighbour (or after it when moving right).
		const before = delta < 0 ? visible[target] : visible[target + 1];
		this.move(itemId, zoneId, before);
	}

	/** Restores the default order, placement and visibility of a container. */
	reset(group: string): void {
		const zones = this.zonesOf(group).map((z) => z.id);
		const ids = new Set(zones.flatMap((z) => this.#lastOrder.get(z) ?? []));
		this.#update((data) => {
			for (const zone of zones) delete data.zones[zone];
			data.always = data.always.filter((id) => !ids.has(id));
			data.spaces = Object.fromEntries(Object.entries(data.spaces).filter(([, s]) => s.group !== group));
			data.hidden = data.hidden.filter((id) => !ids.has(id));
			data.shown = data.shown.filter((id) => !ids.has(id));
			data.display = Object.fromEntries(Object.entries(data.display).filter(([id]) => !ids.has(id)));
		});
	}

	isCustomized(group: string): boolean {
		this.#tracker.track();
		const zones = this.zonesOf(group).map((z) => z.id);
		const ids = new Set(zones.flatMap((z) => this.#lastOrder.get(z) ?? []));
		const { zones: placed, hidden, shown, display, always } = this.#store.value;
		return zones.some((z) => placed[z]) || [...hidden, ...shown, ...always, ...Object.keys(display)].some((id) => ids.has(id));
	}

	/** Hidden items of a container as last arranged, with their labels. */
	hiddenIn(group: string): { id: string; label: string }[] {
		this.#tracker.track();
		const hidden = this.#hiddenIds();
		return this.zonesOf(group)
			.flatMap((z) => this.#lastOrder.get(z.id) ?? [])
			.filter((id) => hidden.has(id))
			.map((id) => ({ id, label: this.labelOf(id) }));
	}

	/** Label of an item seen in the last arrangement (for messages). */
	labelOf(itemId: string): string {
		return this.#labels.get(itemId) ?? itemId;
	}

	#update(mutate: (data: CustomizationData) => void): void {
		this.#store.update(mutate);
		this.#tracker.notify();
		this.#onDidChange.fire();
	}

	dispose(): void {
		this.#onDidChange.dispose();
	}
}

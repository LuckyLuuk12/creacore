import type { Component } from 'svelte';
import { ChangeTracker } from '../events/reactive';
import { fuzzyMatch } from '../search/fuzzy';

export interface QuickPickItem {
	id: string;
	label: string;
	description?: string;
	/** Also found by this, such as the English name in another language. */
	alias?: string;
	/** Right-aligned hint, e.g. a formatted keybinding. */
	hint?: string;
	icon?: Component;
	/** Show the file type icon of this file name instead of `icon`. */
	fileIcon?: string;
	disabled?: boolean;
	/** Section header shown above the first item of each group. */
	group?: string;
}

export interface QuickPickSource<T extends QuickPickItem> {
	/** The items for the current input and the part of it used for filtering. */
	items: T[];
	query: string;
	/** Shown when there are no matches. */
	emptyMessage?: string;
}

export interface QuickPickOptions<T extends QuickPickItem> {
	placeholder?: string;
	/** Initial input value (e.g. `>` for command mode). */
	value?: string;
	/** Static items, or a provider that receives the raw input value. */
	items: T[] | ((value: string) => QuickPickSource<T>);
	/** Keep provider order instead of sorting by match score. */
	keepOrder?: boolean;
	/** Also fuzzy-match the description. */
	matchOnDescription?: boolean;
}

export interface FilteredItem<T extends QuickPickItem> {
	item: T;
	highlights: number[];
}

interface ActivePick {
	options: QuickPickOptions<QuickPickItem>;
	resolve: (item: QuickPickItem | undefined) => void;
}

/**
 * Keyboard-driven pick list used by the command palette and by commands that
 * need a choice (select theme, switch workspace …). Rendering lives in the
 * shell; this service owns state and filtering so it is testable without UI.
 */
export class QuickInputService {
	#active: ActivePick | undefined;
	#value = '';
	#tracker = new ChangeTracker();

	get isOpen(): boolean {
		this.#tracker.track();
		return this.#active !== undefined;
	}

	get value(): string {
		this.#tracker.track();
		return this.#value;
	}

	get placeholder(): string | undefined {
		this.#tracker.track();
		return this.#active?.options.placeholder;
	}

	show<T extends QuickPickItem>(options: QuickPickOptions<T>): Promise<T | undefined> {
		// A new pick replaces the current one, which resolves as cancelled.
		this.#active?.resolve(undefined);
		return new Promise<T | undefined>((resolve) => {
			this.#active = {
				options: options as QuickPickOptions<QuickPickItem>,
				resolve: resolve as (item: QuickPickItem | undefined) => void
			};
			this.#value = options.value ?? '';
			this.#tracker.notify();
		});
	}

	setValue(value: string): void {
		this.#value = value;
		this.#tracker.notify();
	}

	/** Current items after filtering, best match first. */
	filtered(): { items: FilteredItem<QuickPickItem>[]; emptyMessage?: string } {
		this.#tracker.track();
		const active = this.#active;
		if (!active) return { items: [] };
		const { options } = active;
		const source =
			typeof options.items === 'function' ? options.items(this.#value) : { items: options.items, query: this.#value };
		const query = source.query.trim();
		if (!query) {
			return { items: source.items.map((item) => ({ item, highlights: [] })), emptyMessage: source.emptyMessage };
		}
		const scored: { item: QuickPickItem; highlights: number[]; score: number; index: number }[] = [];
		source.items.forEach((item, index) => {
			const match = fuzzyMatch(query, item.label);
			const descMatch = !match && options.matchOnDescription && item.description ? fuzzyMatch(query, item.description) : null;
			if (match) scored.push({ item, highlights: match.indices, score: match.score, index });
			else if (descMatch) scored.push({ item, highlights: [], score: descMatch.score - 50, index });
			else if (item.alias) {
				const alias = fuzzyMatch(query, item.alias);
				if (alias) scored.push({ item, highlights: [], score: alias.score - 20, index });
			}
		});
		if (!options.keepOrder) scored.sort((a, b) => b.score - a.score || a.index - b.index);
		return {
			items: scored.map(({ item, highlights }) => ({ item: { ...item, group: undefined }, highlights })),
			emptyMessage: source.emptyMessage
		};
	}

	accept(item: QuickPickItem): void {
		if (item.disabled) return;
		this.#finish(item);
	}

	cancel(): void {
		this.#finish(undefined);
	}

	#finish(item: QuickPickItem | undefined): void {
		const active = this.#active;
		if (!active) return;
		this.#active = undefined;
		this.#value = '';
		this.#tracker.notify();
		active.resolve(item);
	}
}

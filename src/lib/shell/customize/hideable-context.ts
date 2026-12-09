import { getContext, setContext } from 'svelte';

const KEY = Symbol('hideable-group');

/** Called by a HideableGroup: controls inside it register under `group`. */
export function setHideableGroup(group: string): void {
	setContext(KEY, group);
}

/** The group of the nearest HideableGroup, if any. */
export function getHideableGroup(): string | undefined {
	return getContext<string | undefined>(KEY);
}

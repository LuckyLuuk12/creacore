import { getContext, setContext } from 'svelte';

export type ToolbarOrientation = 'horizontal' | 'vertical';

const KEY = Symbol('toolbar-orientation');

/** Lets toolbar widgets adapt to the toolbar's current axis. */
export function setToolbarOrientation(get: () => ToolbarOrientation): void {
	setContext(KEY, get);
}

/** The toolbar's axis for a widget rendered in it; horizontal elsewhere. */
export function getToolbarOrientation(): () => ToolbarOrientation {
	return getContext<(() => ToolbarOrientation) | undefined>(KEY) ?? (() => 'horizontal');
}

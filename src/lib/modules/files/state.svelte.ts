import type { FolderBrowser } from './folder-browser.svelte';

/**
 * The folder window the Places panel navigates (the last one used), names of
 * places by path, and names of other devices by their root (`/@device/<id>`,
 * kept by the Sync module).
 */
export const filesState = $state<{ active: FolderBrowser | undefined; placeNames: Record<string, string>; deviceNames: Record<string, string> }>({
	active: undefined,
	placeNames: {},
	deviceNames: {}
});

import type { FolderBrowser } from './folder-browser.svelte';

/** The folder window the Places panel navigates (the last one used), and names of places by path. */
export const filesState = $state<{ active: FolderBrowser | undefined; placeNames: Record<string, string> }>({ active: undefined, placeNames: {} });

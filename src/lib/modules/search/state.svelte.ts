import type { SearchModel } from './search-model.svelte';

/** The model of the Search panel while the module is on. */
export const searchState = $state<{ model: SearchModel | undefined }>({ model: undefined });

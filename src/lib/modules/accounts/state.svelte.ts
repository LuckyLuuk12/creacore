import type { AccountsService } from './accounts.svelte';

/** Reactive holder for the accounts service while the module is active. */
export const accountsState = $state<{ service?: AccountsService }>({});

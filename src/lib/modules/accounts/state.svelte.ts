import type { Component } from 'svelte';
import type { AccountsService } from './accounts.svelte';

/** Accounts of a service other than Git hosts (Spotify, ...), added by its module. */
export interface AccountProvider {
	id: string;
	/** Name of the service, e.g. "Spotify". */
	label: string;
	icon?: Component;
	/** The signed-in accounts (reactive). */
	accounts(): { id: string; label: string; description?: string }[];
	signIn(): Promise<unknown>;
	signOut(id: string): Promise<unknown>;
}

/** Reactive holder for the accounts service while the module is active, and the other services' account providers. */
export const accountsState = $state<{ service?: AccountsService; providers: AccountProvider[] }>({ providers: [] });

/** Adds a service's accounts to Manage Accounts, Sign In and Sign Out. Returns a function that removes them. */
export function registerAccountProvider(provider: AccountProvider): () => void {
	accountsState.providers = [...accountsState.providers, provider];
	return () => {
		accountsState.providers = accountsState.providers.filter((p) => p !== provider);
	};
}

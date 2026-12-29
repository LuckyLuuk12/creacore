import type { Application } from '#lib/app/application.svelte.ts';
import type { Assistant } from './assistant.svelte';

/** The module's state while it is on. Its code loads with the first use. */
export const assistantState = $state<{ current?: Assistant }>({});

let loading: Promise<Assistant> | undefined;

export function assistant(app: Application): Promise<Assistant> {
	loading ??= import('./assistant.svelte').then(async (m) => {
		const made = await new m.Assistant(app).load();
		// Turned off while it loaded.
		if (loading) assistantState.current = made;
		return made;
	});
	return loading;
}

export function forget(): void {
	assistantState.current?.dispose();
	assistantState.current = undefined;
	loading = undefined;
}

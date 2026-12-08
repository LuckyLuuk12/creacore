import { getContext, setContext } from 'svelte';
import type { Application } from './application.svelte';

const APP_KEY = Symbol('creacore.app');

/** Makes the application available to the component tree (root layout only). */
export function provideApp(app: Application): void {
	setContext(APP_KEY, app);
}

/** The application instance, from any component below the root. */
export function getApp(): Application {
	const app = getContext<Application | undefined>(APP_KEY);
	if (!app) throw new Error('getApp() called outside the application component tree');
	return app;
}

/** Context map for components mounted outside the tree (dockview panels). */
export function appContextMap(app: Application): Map<unknown, unknown> {
	return new Map<unknown, unknown>([[APP_KEY, app]]);
}

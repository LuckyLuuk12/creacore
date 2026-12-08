/** Application-level events (see core/events/event-bus.ts for the mechanism). */
declare module '#lib/core/events/event-bus.ts' {
	interface AppEvents {
		'app:ready': Record<string, never>;
		'app:willShutdown': Record<string, never>;
		'theme:changed': { themeId: string; scheme: 'light' | 'dark' };
		/** A folder was opened as the workspace, or closed (`root` undefined). */
		'project:changed': { root: string | undefined };
	}
}

export {};

/**
 * Events published by the workspace layer. Declared through AppEvents
 * augmentation so subscribers get typed payloads.
 */
declare module '#lib/core/events/event-bus.ts' {
	interface AppEvents {
		'workspace:changed': { workspaceId: string; previousId: string | undefined };
		'workspace:layoutReset': { workspaceId: string };
		'document:opened': { documentId: string; typeId: string };
		'document:closed': { documentId: string; typeId: string };
		'document:saved': { documentId: string; typeId: string };
		'editor:activeChanged': { viewId: string | undefined; documentId: string | undefined };
		'panel:visibilityChanged': { panelId: string; visible: boolean };
	}
}

export {};

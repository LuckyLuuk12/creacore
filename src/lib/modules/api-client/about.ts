import type { ModuleDefinition } from '#lib/app/module.ts';

export const apiClientModule: ModuleDefinition = {
	id: 'api-client',
	name: 'API Client',
	desktopOnly: true,
	category: 'Tools',
	description: 'Write HTTP requests in .http files, send them and read the answers.',
	enabledByDefault: false,
	suggestFor: { files: ['http', 'rest'] },
	dependencies: ['text-files'],
	load: async () => (await import('./index')).apiClientParts
};

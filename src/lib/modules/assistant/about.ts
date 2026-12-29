import type { ModuleDefinition } from '#lib/app/module.ts';

export const assistantModule: ModuleDefinition = {
	id: 'assistant',
	name: 'AI Assistant',
	category: 'Tools',
	description: 'Chat with an AI of your choice about the open folder: with an API key, a model on your own computer, or an AI program you have. It can read and change files; you see each change and accept it or not.',
	desktopOnly: true,
	computerOnly: true,
	enabledByDefault: false,
	dependencies: ['text-files'],
	load: async () => (await import('./index')).assistantParts
};

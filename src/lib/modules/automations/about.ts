import type { ModuleDefinition } from '#lib/app/module.ts';

export const automationsModule: ModuleDefinition = {
	id: 'automations',
	name: 'Automations',
	category: 'Tools',
	description: 'Resize, convert, rename and move many files with steps you save once and use again. Every result is shown before it is made.',
	enabledByDefault: false,
	suggestFor: { files: ['automation'] },
	dependencies: ['text-files'],
	load: async () => (await import('./index')).automationsParts
};

import type { ModuleDefinition } from '#lib/app/module.ts';

export const templatesModule: ModuleDefinition = {
	id: 'templates',
	name: 'Project Templates',
	category: 'Tools',
	description:
		'Starts a new project from a form: Minecraft plugins, mods and packs, websites, mobile and desktop apps and more. Your own folders and Git repositories can be templates too.',
	enabledByDefault: false,
	load: async () => (await import('./index')).templatesParts
};

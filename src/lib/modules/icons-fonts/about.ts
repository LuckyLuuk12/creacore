import type { ModuleDefinition } from '#lib/app/module.ts';

export const iconsFontsModule: ModuleDefinition = {
	id: 'icons-fonts',
	name: 'Icons and Fonts',
	category: 'Graphics',
	description: 'Make the icons for Windows, websites, Android and macOS from one picture, and view and compare fonts.',
	enabledByDefault: false,
	suggestFor: { files: ['ttf', 'otf', 'woff', 'woff2'] },
	load: async () => (await import('./index')).iconsFontsParts
};

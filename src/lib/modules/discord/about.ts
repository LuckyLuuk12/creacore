import type { ModuleDefinition } from '#lib/app/module.ts';

export const discordModule: ModuleDefinition = {
	id: 'discord',
	name: 'Discord Rich Presence',
	desktopOnly: true,
	category: 'Integrations',
	description: 'Shows what you are working on in your Discord status.',
	// Shares what you work on with others: only after you turn it on in Plugins.
	enabledByDefault: false,
	activation: 'startup',
	load: async () => (await import('./index')).discordParts
};

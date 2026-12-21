import Cast from '@lucide/svelte/icons/cast';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { DiscordService, type DiscordStatus } from './service.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'discord.enabled': boolean;
		'discord.applicationId': string;
		'discord.showFileName': boolean;
		'discord.showProjectName': boolean;
		'discord.showRepositoryButton': boolean;
		'discord.idleMinutes': number;
		'discord.largeImage': string;
		'discord.hiddenProjects': string[];
	}
}

const STATUS_TEXT: Record<DiscordStatus, string> = {
	off: 'Discord activity is off',
	connected: 'Showing your activity in Discord',
	unavailable: 'Discord is not running; trying again every 30 seconds',
	noClientId: 'Set a Discord application id in Settings > Discord',
	paused: 'Discord activity is paused for this session'
};

/**
 * Discord Rich Presence: shows in Discord what you are working on in
 * CreaCore (file, project, time spent), through the Discord app running on
 * this computer. See docs/decisions/0025-discord-rich-presence.md.
 */
export const discordModule: ModuleDefinition = {
	id: 'discord',
	name: 'Discord Rich Presence',
	desktopOnly: true,
	category: 'Integrations',
	description: 'Shows what you are working on in your Discord status.',
	// Shares what you work on with others: only after you turn it on in Plugins.
	enabledByDefault: false,
	activation: 'startup',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		const category = 'Discord';
		subs.add(
			app.settings.register([
				{ key: 'discord.enabled', title: 'Show Activity in Discord', description: 'Show the file and project you are working on in your Discord status. Needs the Discord app running on this computer.', category, type: 'boolean', default: true },
				{ key: 'discord.showFileName', title: 'Show File Name', description: 'Name the open file. Off: only the kind of work ("Editing a file").', category, type: 'boolean', default: true },
				{ key: 'discord.showProjectName', title: 'Show Project Name', description: 'Name the open folder. Off: "Working on a project".', category, type: 'boolean', default: true },
				{ key: 'discord.showRepositoryButton', title: 'Show Repository Button', description: 'Add a "View Repository" button linking to the project\'s GitHub, GitLab, Bitbucket or Codeberg page (from the origin remote). Only for public repositories you want to share.', category, type: 'boolean', default: false },
				{ key: 'discord.idleMinutes', title: 'Idle After (Minutes)', description: 'Show "Idle" after this many minutes without typing or clicking. 0 never does.', category, type: 'number', default: 5, min: 0, max: 120, step: 1 },
				{ key: 'discord.applicationId', title: 'Application ID', description: 'The Discord application whose name and art the activity uses (create one at discord.com/developers). Empty uses the one built into this release.', category, type: 'string', default: '', placeholder: 'Built in' },
				{ key: 'discord.largeImage', title: 'Large Image', description: 'Name of an art asset of the Discord application, or an https image address.', category, type: 'string', default: 'logo', placeholder: 'logo' },
				{ key: 'discord.hiddenProjects', title: 'Hidden Projects', description: 'Folders shown only as "Working on a private project". Use "Discord: Hide This Project" to add the open one.', category, type: 'json', default: [] }
			])
		);

		const service = new DiscordService(app);
		subs.add(service);

		const commands = [
			{
				id: 'discord.toggleProjectHidden',
				title: 'Hide or Show This Project in Discord',
				enablement: 'projectOpen',
				handler: () => {
					service.toggleProjectHidden();
					app.notifications.info(service.projectHidden ? 'Discord shows this project as private' : 'Discord shows this project by name');
				}
			},
			{
				id: 'discord.togglePaused',
				title: 'Pause or Resume Discord Activity',
				handler: () => service.setPaused(!service.paused)
			},
			{
				id: 'discord.menu',
				title: 'Discord Activity…',
				hideFromPalette: true,
				handler: async () => {
					const picked = await app.quickInput.show({
						placeholder: STATUS_TEXT[service.status],
						keepOrder: true,
						items: [
							{ id: 'pause', label: service.paused ? 'Resume for This Session' : 'Pause for This Session' },
							...(app.project.root ? [{ id: 'hide', label: service.projectHidden ? 'Show This Project by Name' : 'Hide This Project (Show as Private)' }] : []),
							{ id: 'settings', label: 'Discord Settings' }
						]
					});
					if (picked?.id === 'pause') service.setPaused(!service.paused);
					else if (picked?.id === 'hide') await app.run('discord.toggleProjectHidden');
					else if (picked?.id === 'settings') await app.run('preferences.openSettings', 'Discord');
				}
			}
		];
		for (const c of commands) subs.add(app.commands.register({ ...c, category: 'Discord', owner: id }));

		subs.add(
			app.statusBar.register({
				id: 'discord.status',
				name: 'Discord Activity',
				alignment: 'right',
				priority: 10,
				icon: Cast,
				text: () => (service.status === 'paused' ? 'Paused' : service.status === 'connected' && service.projectHidden ? 'Private' : ''),
				tooltip: () => STATUS_TEXT[service.status],
				command: 'discord.menu',
				when: 'isTauri && discordEnabled'
			})
		);
	}
};

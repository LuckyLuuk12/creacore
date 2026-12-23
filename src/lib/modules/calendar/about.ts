import type { ModuleDefinition } from '#lib/app/module.ts';

export const calendarModule: ModuleDefinition = {
	id: 'calendar',
	name: 'Calendar Files',
	category: 'Editors',
	description: 'Shows calendars and invitations (.ics) by month or as a list, with repeats and time zones worked out. An event can become a task.',
	enabledByDefault: false,
	suggestFor: { files: ['ics'] },
	load: async () => (await import('./index')).calendarParts
};

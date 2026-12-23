import CalendarDays from '@lucide/svelte/icons/calendar-days';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';

export const CALENDAR_VIEWER = 'calendar.viewer';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'calendar.view': 'month' | 'list';
		'calendar.weekStart': 'system' | 'monday' | 'sunday';
	}
}

const calendarDocument = (path: string): DocumentInit => ({ typeId: CALENDAR_VIEWER, title: basename(path), resource: path, singletonKey: `${CALENDAR_VIEWER}:${path}` });

/** Shows calendars (.ics) by month or as a list. */
export const calendarModule: ModuleDefinition = {
	id: 'calendar',
	name: 'Calendar Files',
	category: 'Editors',
	description: 'Shows calendars and invitations (.ics) by month or as a list, with repeats and time zones worked out. An event can become a task.',
	enabledByDefault: false,
	suggestFor: { files: ['ics'] },

	register({ app, subscriptions: subs, id }) {
		const category = 'Calendar';
		subs.add(
			app.settings.register([
				{
					key: 'calendar.view',
					type: 'enum',
					default: 'month',
					options: [
						{ value: 'month', label: 'Month' },
						{ value: 'list', label: 'List' }
					],
					title: 'Show Calendars As',
					description: 'A month at a time, or the events under each other. A file with a few events opens as a list.',
					category
				},
				{
					key: 'calendar.weekStart',
					type: 'enum',
					default: 'system',
					options: [
						{ value: 'system', label: 'As usual in your language' },
						{ value: 'monday', label: 'Monday' },
						{ value: 'sunday', label: 'Sunday' }
					],
					title: 'First Day of the Week',
					description: 'The day that a week starts with.',
					category
				}
			])
		);
		subs.add(
			app.editors.register({
				typeId: CALENDAR_VIEWER,
				label: 'Calendar',
				icon: CalendarDays,
				owner: id,
				component: () => import('./CalendarViewer.svelte'),
				files: { extensions: ['ics', 'ical', 'ifb'], first: ['ics', 'ical'], priority: 'default', open: async (path) => calendarDocument(path) },
				session: {
					save: (document) => ({ path: document.resource }),
					restore: (state) => {
						const path = (state as { path?: unknown } | undefined)?.path;
						return typeof path === 'string' ? calendarDocument(path) : undefined;
					}
				}
			})
		);
	}
};

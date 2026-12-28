import { t } from '#lib/i18n/index.ts';
import Bell from '@lucide/svelte/icons/bell';
import type { ModuleDefinition } from '#lib/app/module.ts';

export const NOTIFICATIONS_PANEL = 'workbench.notifications';

/**
 * Notification center: the history panel and the status bar bell and
 * progress items. Toasts themselves are part of the shell and always work.
 */
export const notificationsModule: ModuleDefinition = {
	id: 'notifications',
	name: 'Notification Center',
	description: 'Notification history panel and status bar indicators for notifications and background tasks.',
	category: 'Tools',
	activation: 'startup',
	register({ app, subscriptions: subs, id }) {
		subs.add(
			app.panels.register({
				id: NOTIFICATIONS_PANEL,
				title: 'Notifications',
				icon: Bell,
				defaultLocation: 'bottom',
				owner: id,
				component: () => import('./NotificationsPanel.svelte')
			})
		);
		subs.add(
			app.commands.register({
				id: 'notifications.show',
				title: 'Show Notifications',
				category: 'Notifications',
				icon: Bell,
				owner: id,
				handler: () => {
					app.workbench.showPanel(NOTIFICATIONS_PANEL);
					app.notifications.markAllRead();
				}
			})
		);
		subs.add(
			app.commands.register({
				id: 'notifications.clearAll',
				title: 'Clear All Notifications',
				category: 'Notifications',
				owner: id,
				handler: () => app.notifications.clearAll()
			})
		);
		subs.add(app.menus.registerItems([{ menu: 'view', command: 'notifications.show', title: 'Notifications', group: '3_views' }]));
	},
	activate({ app, subscriptions: subs }) {
		subs.add(
			app.statusBar.register({
				id: 'workbench.progress',
				name: 'Background Tasks',
				alignment: 'right',
				priority: 200,
				text: () => {
					const running = app.notifications.all().filter((n) => n.progress);
					if (!running.length) return '';
					const first = running[0]!;
					const pct = first.progress?.fraction !== undefined ? ` ${Math.round(first.progress.fraction * 100)}%` : '';
					return running.length > 1 ? t(`${running.length} tasks running`) : `${first.title}${pct}`;
				},
				command: 'notifications.show'
			})
		);
		subs.add(
			app.statusBar.register({
				id: 'workbench.notifications',
				name: 'Notifications',
				alignment: 'right',
				priority: 0,
				icon: Bell,
				text: () => {
					const unread = app.notifications.unreadCount();
					return unread ? String(unread) : '';
				},
				tooltip: () => `${app.notifications.unreadCount()} unread notification(s)`,
				command: 'notifications.show'
			})
		);
	}
};

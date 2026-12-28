import type { Application } from '#lib/app/application.svelte.ts';
import { t } from '#lib/i18n/index.ts';
import { live } from './state.svelte';

/** Keeps the context key in step, and tells when somebody waits. Returns how to stop. */
export function watchSession(app: Application, show: () => void): () => void {
	return $effect.root(() => {
		$effect(() => app.context.set('liveShare', !!live.session));
		$effect(() => {
			if (!live.people) return;
			live.people.asks = (name) =>
				app.notifications.notify({
					severity: 'info',
					title: t('"{0}" wants to join', name),
					message: t('Compare the code with them, then let them in or not.'),
					timeout: 20_000,
					actions: [{ label: t('Show'), primary: true, run: show }]
				});
		});
	});
}

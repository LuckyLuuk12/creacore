import type { Application } from '#lib/app/application.svelte.ts';
import { hasWindows } from '#lib/app/native.ts';
import { ContextKeys } from '#lib/core/context/context-key-service.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { t } from '#lib/i18n/index.ts';
import { offerRestart } from './language';

/** Developer Mode (ADR 0075): the developer tools of the window, off by default. */
export function followDeveloperMode(app: Application): Disposable {
	const debug = !!app.info?.debug;
	/** Windows opens them in any window; elsewhere a window has them from its start or not at all. */
	const ready = debug || app.info?.platform === 'windows' || app.settings.get('developer.mode');
	const apply = (on: boolean) => app.context.set(ContextKeys.developerMode, hasWindows() && (on || debug) && ready);
	apply(app.settings.get('developer.mode'));
	return app.settings.watch('developer.mode', (on) => {
		apply(on);
		// Only the window it was changed in asks.
		if (on && !ready && document.hasFocus()) void offerRestart(app, t('The developer tools are there after a restart. Your open files come back.'));
	});
}

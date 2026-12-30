import { relaunch } from '#lib/app/native.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { isMobile } from '#lib/core/platform/platform.ts';
import { t, language, resolveLanguage, storeChoice, storedChoice, takeWebsiteChoice, type LanguageChoice } from '#lib/i18n/index.ts';

/**
 * The texts load before the settings do, from a copy of the choice
 * (`i18n/index.ts`). This keeps that copy right, and offers the restart that
 * another language needs.
 */
export function followLanguage(app: Application): Disposable {
	const website = takeWebsiteChoice();
	if (website) app.settings.set('workbench.language', website);
	const choice = app.settings.get('workbench.language');
	if (choice !== storedChoice() && storeChoice(choice) && resolveLanguage(choice) !== language()) {
		// The copy was gone or old: once more, now in the right language.
		location.reload();
	}
	return app.settings.onDidChange(({ keys }) => {
		if (!keys.includes('workbench.language')) return;
		const next = app.settings.get('workbench.language');
		storeChoice(next);
		// Only the window it was changed in asks.
		if (!switching && resolveLanguage(next) !== language() && document.hasFocus()) void offerRestart(app, t('The new language shows after a restart. Your open files come back.'));
	});
}

let switching = false;

/** Another language without asking, while nothing is open yet: the first start. */
export async function switchLanguage(app: Application, choice: LanguageChoice): Promise<void> {
	switching = true;
	app.settings.set('workbench.language', choice);
	storeChoice(choice);
	if (resolveLanguage(choice) !== language()) {
		await app.flush();
		location.reload();
	}
	switching = false;
}

/** Asks to restart now, after a change that needs it. */
export async function offerRestart(app: Application, message: string): Promise<void> {
	const choice = await app.dialogs.confirm({
		title: 'Restart CreaCore?',
		message,
		buttons: [
			{ id: 'restart', label: 'Restart Now', kind: 'primary' },
			{ id: 'cancel', label: 'Later', kind: 'secondary' }
		],
		cancelId: 'cancel'
	});
	if (choice !== 'restart' || !(await app.prepareRestart())) return;
	if (isMobile) location.reload();
	else await relaunch();
}

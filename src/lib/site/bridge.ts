/**
 * Between the website (`/site`, the tutorial and documentation) and the app.
 * The app keeps running, hidden, while the website is shown; these take the
 * person back and can run a command there ("Try it" in the tutorial).
 */
import { goto } from '$app/navigation';
import type { Application } from '#lib/app/application.svelte.ts';

export const SITE_ROOT = '/site';

let running: Application | undefined;
/** The app's window title while the website shows its own. */
let appTitle: string | undefined;

/** Set by the app host while the app exists. */
export function setRunningApp(app: Application | undefined): void {
	running = app;
}

export function isSitePath(path: string): boolean {
	return path === SITE_ROOT || path.startsWith(`${SITE_ROOT}/`);
}

/** Opens a page of the website over the app. */
export function openSite(page = ''): Promise<void> {
	if (!isSitePath(location.pathname)) appTitle = document.title;
	return goto(page ? `${SITE_ROOT}/${page}` : SITE_ROOT);
}

/** Gives the window back the app's title, once the website is closed (by a button or the browser's Back). */
export function restoreAppTitle(): void {
	if (appTitle !== undefined) document.title = appTitle;
	appTitle = undefined;
}

/** Back to the app (starting it when the website was opened directly), then runs `command` there. */
export async function backToApp(command?: string, ...args: unknown[]): Promise<void> {
	await goto('/');
	if (!command) return;
	for (let waited = 0; waited < 15_000; waited += 100) {
		if (running?.ready) {
			// One frame so the workbench is visible and measured before the command opens something.
			await new Promise((resolve) => requestAnimationFrame(resolve));
			await running.run(command, ...args);
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

/** Whether the app has a command (plugins can be off, and some only exist on a computer). */
export function hasCommand(command: string): boolean {
	return !running || running.commands.all().some((c) => c.id === command);
}

/** Whether the app is running behind the website (opened from it, rather than at the website's address). */
export function appRunning(): boolean {
	return !!running;
}

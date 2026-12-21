/**
 * Updates of the web version (docs/decisions/0044): a deploy is the update.
 * The service worker of a new deploy waits; this offers a reload, after
 * which the new version takes over. Only web builds (`VITE_TARGET=web`)
 * register the worker, so development and the desktop app are unaffected.
 */
import type { Application } from './application.svelte';

export function isWebBuild(): boolean {
	return import.meta.env.VITE_TARGET === 'web' && !import.meta.env.DEV;
}

export async function registerWebUpdates(app: Application): Promise<void> {
	if (!isWebBuild() || !('serviceWorker' in navigator)) return;
	const registration = await navigator.serviceWorker.register('/service-worker.js');
	let offered = false;

	const offer = (worker: ServiceWorker) => {
		if (offered) return;
		offered = true;
		app.notifications.notify({
			severity: 'info',
			title: 'A new version of CreaCore is ready',
			message: 'Reload to use it. Your files stay where they are.',
			timeout: 0,
			actions: [{ label: 'Reload', primary: true, run: () => worker.postMessage('skip-waiting') }]
		});
	};

	// The first worker takes over without asking; later ones wait for the reload.
	let reloading = false;
	const hadController = !!navigator.serviceWorker.controller;
	navigator.serviceWorker.addEventListener('controllerchange', () => {
		if (!hadController || reloading) return;
		reloading = true;
		location.reload();
	});

	if (registration.waiting && hadController) offer(registration.waiting);
	registration.addEventListener('updatefound', () => {
		const worker = registration.installing;
		worker?.addEventListener('statechange', () => {
			if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
		});
	});
	// Open tabs look for a new deploy now and then.
	setInterval(() => void registration.update().catch(() => undefined), 60 * 60 * 1000);
}

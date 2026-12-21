/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
/**
 * Service worker of the web version (docs/decisions/0044). Registered by
 * web-updates.ts in web builds only; the desktop app never registers it.
 *
 * - The page itself: network first, the cached copy when offline.
 * - Hashed app files (`/_app/immutable/`): cached on first use, then served
 *   from the cache. Nothing large is fetched ahead of time.
 * - Other files of the site: network first, cached copy when offline.
 * A new version waits until the page asks it to take over (after the
 * person agrees to reload), so an open page never mixes two versions.
 */
import { version } from '$app/env';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `creacore-${version}`;
const SHELL = '/';

sw.addEventListener('install', (event) => {
	event.waitUntil(caches.open(CACHE).then((cache) => cache.add(SHELL)));
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
			await sw.clients.claim();
		})()
	);
});

sw.addEventListener('message', (event) => {
	if (event.data === 'skip-waiting') void sw.skipWaiting();
});

async function networkFirst(request: Request, fallback?: string): Promise<Response> {
	const cache = await caches.open(CACHE);
	try {
		const response = await fetch(request);
		if (response.ok) await cache.put(fallback ?? request, response.clone());
		return response;
	} catch (error) {
		const cached = await cache.match(fallback ?? request);
		if (cached) return cached;
		throw error;
	}
}

async function cacheFirst(request: Request): Promise<Response> {
	const cache = await caches.open(CACHE);
	const cached = await cache.match(request);
	if (cached) return cached;
	const response = await fetch(request);
	if (response.ok) await cache.put(request, response.clone());
	return response;
}

sw.addEventListener('fetch', (event) => {
	const request = event.request;
	const url = new URL(request.url);
	if (request.method !== 'GET' || url.origin !== sw.location.origin) return;
	// Pages of their own (the Spotify sign-in callback, which carries a one-time code) are never cached.
	if (/\.html?$/.test(url.pathname) && url.pathname !== '/index.html') return;
	// Every other page is the app itself (single-page fallback).
	if (request.mode === 'navigate') event.respondWith(networkFirst(request, SHELL));
	else if (url.pathname.startsWith('/_app/immutable/')) event.respondWith(cacheFirst(request));
	else if (url.pathname !== '/service-worker.js') event.respondWith(networkFirst(request));
});

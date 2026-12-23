/**
 * Spotify in the web version (docs/decisions/0044), mirroring the desktop
 * side (spotify.rs) without a server:
 * - Sign-in is OAuth with PKCE in a popup. Spotify sends it back to
 *   `/spotify-callback.html` on this site (written by scripts/build-web.ts),
 *   which hands the answer over a BroadcastChannel: the site's
 *   Cross-Origin-Opener-Policy cuts the popup off from this window.
 * - The refresh token and client ID are kept in this browser's IndexedDB;
 *   access tokens only in memory. A web page cannot hide them from its own
 *   scripts, so the site's Content Security Policy (scripts from the site
 *   only) is what keeps them in. The scopes allow playlists and playback,
 *   nothing else.
 * - Requests go to api.spotify.com only, through the same rules as the
 *   desktop app: reading only the listed paths, reordering only by moving
 *   ranges, adding without ever removing.
 */
import type { Backend, SpotifyAccount } from './api';

const AUTHORIZE = 'https://accounts.spotify.com/authorize';
const TOKEN = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SCOPES =
	'playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public user-read-private user-read-playback-state user-modify-playback-state';
export const CALLBACK_PATH = '/spotify-callback.html';
export const CALLBACK_CHANNEL = 'creacore-spotify';
const SIGN_IN_LIMIT = 5 * 60_000;

// ---- checks (same rules as spotify.rs) --------------------------------------------------

export const isId = (id: string) => /^[A-Za-z0-9]{1,64}$/.test(id);

/** Paths that may be read (GET only): the user's playlists and the music in them. */
export function isReadablePath(path: string): boolean {
	const [route = '', query = ''] = path.split(/\?(.*)/s);
	const parts = route.split('/');
	const [a, b, c] = parts;
	let allowed = false;
	if (parts.length === 1) allowed = ['me', 'artists', 'albums', 'tracks', 'audio-features'].includes(a!);
	else if (parts.length === 2) allowed = (a === 'me' && ['playlists', 'player', 'tracks'].includes(b!)) || ((a === 'playlists' || a === 'artists') && isId(b!));
	else if (parts.length === 3)
		allowed =
			(a === 'me' && b === 'player' && c === 'devices') ||
			(a === 'playlists' && isId(b!) && (c === 'tracks' || c === 'items')) ||
			(a === 'users' && /^[A-Za-z0-9._-]+$/.test(b!) && c === 'playlists');
	return allowed && /^[A-Za-z0-9=&,()._\-%:]*$/.test(query);
}

// ---- storage ----------------------------------------------------------------------------

interface Stored {
	refreshToken: string;
	clientId: string;
}

function store(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open('creacore-spotify', 1);
		request.onupgradeneeded = () => request.result.createObjectStore('accounts');
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function stored(account: string, value?: Stored | null): Promise<Stored | undefined> {
	const db = await store();
	try {
		return await new Promise((resolve, reject) => {
			const tx = db.transaction('accounts', value === undefined ? 'readonly' : 'readwrite');
			const accounts = tx.objectStore('accounts');
			const request = value === undefined ? accounts.get(account) : value === null ? accounts.delete(account) : accounts.put(value, account);
			tx.oncomplete = () => resolve(value === undefined ? (request.result as Stored | undefined) : undefined);
			tx.onerror = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}

// ---- tokens -----------------------------------------------------------------------------

const access = new Map<string, { token: string; expires: number }>();

function randomText(bytes: number): string {
	const data = crypto.getRandomValues(new Uint8Array(bytes));
	return base64Url(data);
}

function base64Url(data: Uint8Array): string {
	return btoa(String.fromCharCode(...data))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');
}

async function tokenRequest(form: Record<string, string>): Promise<{ access_token?: string; refresh_token?: string; expires_in?: number }> {
	const response = await fetch(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) }).catch(() => {
		throw new Error('cannot reach Spotify');
	});
	const body = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(`Spotify refused the sign-in: ${body.error_description ?? body.error ?? response.status}`);
	return body;
}

function remember(account: string, token: string, expiresIn = 3600): void {
	access.set(account, { token, expires: Date.now() + Math.max(60, expiresIn - 60) * 1000 });
}

const renewing = new Map<string, Promise<string>>();

async function tokenFor(account: string, renew: boolean): Promise<string> {
	const known = access.get(account);
	if (!renew && known && known.expires > Date.now()) return known.token;
	// A refresh token works once: requests at the same time share one renewal.
	let running = renewing.get(account);
	if (!running) renewing.set(account, (running = renewToken(account).finally(() => renewing.delete(account))));
	return running;
}

async function renewToken(account: string): Promise<string> {
	const saved = await stored(account);
	if (!saved) throw new Error('Sign in to this Spotify account again.');
	const tokens = await tokenRequest({ grant_type: 'refresh_token', refresh_token: saved.refreshToken, client_id: saved.clientId }).catch((e: Error) => {
		throw new Error(`${e.message}. Sign in to this Spotify account again.`);
	});
	if (!tokens.access_token) throw new Error('Spotify sent no access token');
	// Spotify may rotate the refresh token.
	if (tokens.refresh_token && tokens.refresh_token !== saved.refreshToken) await stored(account, { ...saved, refreshToken: tokens.refresh_token });
	remember(account, tokens.access_token, tokens.expires_in);
	return tokens.access_token;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One Web API request, with token renewal, waiting out rate limits and retrying brief server errors. */
async function request(account: string, method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
	let renewed = false;
	for (let attempt = 1; ; attempt++) {
		const token = await tokenFor(account, false);
		let response: Response;
		try {
			response = await fetch(`${API}/${path}`, {
				method,
				headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
		} catch {
			if (attempt < 3) {
				await wait(500 * attempt);
				continue;
			}
			throw new Error('cannot reach Spotify');
		}
		if (response.status === 401 && !renewed) {
			renewed = true;
			await tokenFor(account, true);
			continue;
		}
		if (response.status === 429 && attempt < 8) {
			await wait(Math.min(60, Math.max(1, Number(response.headers.get('retry-after')) || 2)) * 1000);
			continue;
		}
		if (response.status >= 500 && attempt < 4) {
			await wait(800 * attempt);
			continue;
		}
		const text = await response.text();
		let value: unknown = null;
		if (text.trim()) {
			try {
				value = JSON.parse(text);
			} catch {
				value = text;
			}
		}
		return { status: response.status, body: value };
	}
}

/** A request that must succeed. */
async function ok(account: string, method: 'PUT' | 'POST', path: string, body?: unknown): Promise<unknown> {
	const { status, body: value } = await request(account, method, path, body);
	if (status >= 200 && status < 300) return value;
	const message = (value as { error?: { message?: string } } | null)?.error?.message ?? `Spotify answered ${status}`;
	if (status === 403)
		throw new Error(`${message} (Spotify does not allow this for this account or this Spotify app; apps can only change playlists the account owns or collaborates on)`);
	throw Object.assign(new Error(status === 404 ? `${message} (not found)` : message), { status });
}

/** A playlist's `tracks` became `items` in February 2026; older API versions only know `tracks`. */
async function withItemsPath(run: (items: string) => Promise<unknown>): Promise<unknown> {
	try {
		return await run('items');
	} catch (error) {
		if ((error as { status?: number }).status !== 404) throw error;
		return run('tracks').catch(() => {
			throw error;
		});
	}
}

const snapshotOf = (value: unknown) => (value as { snapshot_id?: string } | null)?.snapshot_id ?? '';

function accountOf(me: { id?: string; display_name?: string | null; product?: string; images?: { url: string }[] }): SpotifyAccount {
	if (!me.id) throw new Error('Spotify sent no user ID');
	return { id: me.id, name: me.display_name || me.id, product: me.product ?? null, image: me.images?.at(-1)?.url ?? null };
}

// ---- sign-in ----------------------------------------------------------------------------

let cancelSignIn: (() => void) | undefined;

function waitForCallback(state: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const channel = new BroadcastChannel(CALLBACK_CHANNEL);
		const done = () => {
			clearTimeout(timer);
			channel.close();
			cancelSignIn = undefined;
		};
		const timer = setTimeout(() => {
			done();
			reject(new Error('sign-in timed out: the sign-in window did not come back within five minutes'));
		}, SIGN_IN_LIMIT);
		cancelSignIn = () => {
			done();
			reject(new Error('sign-in cancelled'));
		};
		channel.onmessage = (event: MessageEvent<{ state?: string; code?: string; error?: string }>) => {
			// Answers to another sign-in (another tab) are not ours.
			if (event.data?.state !== state) return;
			done();
			if (event.data.error) reject(new Error(event.data.error === 'access_denied' ? 'sign-in was cancelled in the browser' : `Spotify answered: ${event.data.error}`));
			else if (event.data.code) resolve(event.data.code);
			else reject(new Error('Spotify sent no sign-in code'));
		};
	});
}

export function createWebBackend(): Backend {
	const redirectUri = `${location.origin}${CALLBACK_PATH}`;
	return {
		demo: false,
		info: async () => ({ redirectUri, builtInClientId: (import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined) || null }),

		async signIn(clientId) {
			const id = clientId?.trim() ?? '';
			if (!/^[A-Za-z0-9]{16,64}$/.test(id)) throw new Error('that is not a Spotify client ID');
			const verifier = randomText(48);
			const challenge = base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
			const state = randomText(18);
			const url = new URL(AUTHORIZE);
			url.search = new URLSearchParams({
				client_id: id,
				response_type: 'code',
				redirect_uri: redirectUri,
				code_challenge_method: 'S256',
				code_challenge: challenge,
				state,
				scope: SCOPES,
				show_dialog: 'true'
			}).toString();
			cancelSignIn?.();
			const answer = waitForCallback(state);
			if (!window.open(url, 'creacore-spotify', 'popup,width=480,height=760')) {
				cancelSignIn?.();
				await answer.catch(() => undefined);
				throw new Error('The browser blocked the sign-in window. Allow pop-ups for this site and try again.');
			}
			const code = await answer;
			const tokens = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: id, code_verifier: verifier });
			if (!tokens.access_token || !tokens.refresh_token) throw new Error('Spotify sent no tokens');
			const me = await fetch(`${API}/me`, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
			const body = await me.json().catch(() => ({}));
			if (!me.ok) {
				const hint =
					me.status === 403
						? ' (a Spotify app on the Personal tier only works for its owner, who needs Premium, and up to five users added under User Management in the developer dashboard)'
						: '';
				throw new Error(`Spotify refused to tell who signed in: ${body?.error?.message ?? me.status}${hint}`);
			}
			const account = accountOf(body);
			await stored(account.id, { refreshToken: tokens.refresh_token, clientId: id });
			remember(account.id, tokens.access_token, tokens.expires_in);
			return account;
		},

		cancelSignIn: async () => cancelSignIn?.(),

		async signOut(account) {
			access.delete(account);
			await stored(account, null);
		},

		get(account, path) {
			if (!isReadablePath(path)) return Promise.reject(new Error(`not a readable Spotify path: ${path}`));
			return request(account, 'GET', path);
		},

		async move(account, playlist, start, before, length, snapshot) {
			if (!isId(playlist)) throw new Error(`not a Spotify ID: ${playlist}`);
			const body = { range_start: start, insert_before: before, range_length: length, ...(snapshot ? { snapshot_id: snapshot } : {}) };
			return snapshotOf(await withItemsPath((items) => ok(account, 'PUT', `playlists/${playlist}/${items}`, body)));
		},

		async add(account, playlist, uris, position) {
			if (!isId(playlist)) throw new Error(`not a Spotify ID: ${playlist}`);
			if (!uris.length || uris.length > 100 || !uris.every((u) => u.startsWith('spotify:track:') || u.startsWith('spotify:episode:'))) {
				throw new Error('only up to 100 Spotify track or episode URIs can be added at once');
			}
			const body = { uris, ...(position === undefined ? {} : { position }) };
			return snapshotOf(await withItemsPath((items) => ok(account, 'POST', `playlists/${playlist}/${items}`, body)));
		},

		async play(account, playlist, position, device) {
			if (!isId(playlist)) throw new Error(`not a Spotify ID: ${playlist}`);
			if (device && !isId(device) && !/^[0-9a-f]+$/i.test(device)) throw new Error('bad device');
			const query = device ? `?device_id=${device}` : '';
			// Spotify's own shuffle would hide the order made here.
			await request(account, 'PUT', `me/player/shuffle?state=false${query.replace('?', '&')}`).catch(() => undefined);
			return request(account, 'PUT', `me/player/play${query}`, { context_uri: `spotify:playlist:${playlist}`, ...(position === undefined ? {} : { offset: { position } }) });
		},

		async pause(account) {
			await request(account, 'PUT', 'me/player/pause');
		}
	};
}

import { fromBase64Url, toBase64Url } from './crypto';

export const SITE = 'https://creacore.kablan.nl';

export interface ShareLink {
	/** Names the room at the link service. */
	room: string;
	/** Encrypts what goes through it. Stays after the "#", which browsers do not send. */
	key: Uint8Array<ArrayBuffer>;
}

/** Where links find each other: the site itself, or a Worker started for development. */
export function serviceUrl(room: string): string {
	const base = import.meta.env.VITE_LIVE_SERVICE || SITE;
	return `${base.replace(/^http/, 'ws')}/api/live/${room}`;
}

export function newLink(): ShareLink {
	return { room: toBase64Url(crypto.getRandomValues(new Uint8Array(16))), key: crypto.getRandomValues(new Uint8Array(32)) };
}

export function formatLink(link: ShareLink, site = import.meta.env.DEV && typeof location !== 'undefined' ? location.origin : SITE): string {
	return `${site}/site/join#${link.room}.${toBase64Url(link.key)}`;
}

/** Reads a whole link, or only what is after its "#". */
export function parseLink(text: string): ShareLink | undefined {
	const match = /(?:^|#)([\w-]{22})\.([\w-]{43})$/.exec(text.trim());
	return match ? { room: match[1]!, key: fromBase64Url(match[2]!) } : undefined;
}

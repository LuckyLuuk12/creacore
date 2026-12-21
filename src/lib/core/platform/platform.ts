/**
 * Platform detection. Kept free of Tauri imports so it can be used in tests
 * and in the plain-browser development mode.
 */

export type OperatingSystem = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'unknown';

function detectOs(): OperatingSystem {
	if (typeof navigator === 'undefined') return 'unknown';
	const ua = navigator.userAgent.toLowerCase();
	// Phones first: Android says "Linux" and iOS "Mac OS X" as well.
	if (ua.includes('android')) return 'android';
	if (/iphone|ipad|ipod/.test(ua)) return 'ios';
	if (ua.includes('windows')) return 'windows';
	if (ua.includes('mac os') || ua.includes('macintosh')) return 'macos';
	if (ua.includes('linux')) return 'linux';
	return 'unknown';
}

export const os: OperatingSystem = detectOs();
export const isMac = os === 'macos';
/** Android or iOS: one full-screen window, no window controls, no menus on hover. */
export const isMobile = os === 'android' || os === 'ios';

/**
 * True when running inside the Tauri webview. Otherwise this is the web
 * version (docs/decisions/0044) or the browser preview during development.
 */
export function isTauri(): boolean {
	return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Platform detection. Kept free of Tauri imports so it can be used in tests
 * and in the plain-browser development mode.
 */

export type OperatingSystem = 'windows' | 'macos' | 'linux' | 'unknown';

function detectOs(): OperatingSystem {
	if (typeof navigator === 'undefined') return 'unknown';
	const ua = navigator.userAgent.toLowerCase();
	if (ua.includes('windows')) return 'windows';
	if (ua.includes('mac os') || ua.includes('macintosh')) return 'macos';
	if (ua.includes('linux')) return 'linux';
	return 'unknown';
}

export const os: OperatingSystem = detectOs();
export const isMac = os === 'macos';

/** True when running inside the Tauri webview (as opposed to a plain browser). */
export function isTauri(): boolean {
	return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

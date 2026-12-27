import type { ExtensionManifest } from './registry';

/**
 * What CreaCore can do with an extension, read from its manifest: whether
 * its code can run here (a web build, in the sandboxed extension host) and
 * which of its contributions are used. Everything else is listed, so users
 * see what to expect before and after installing.
 */

/** Contribution points CreaCore reads. */
export const SUPPORTED_CONTRIBUTIONS: Record<string, string> = {
	themes: 'Color themes',
	commands: 'Commands in the command palette',
	keybindings: 'Keyboard shortcuts',
	configuration: 'Settings (read by the extension, edited as JSON)',
	menus: 'Menus and buttons for files, the editor and its views',
	submenus: 'Menus and buttons for files, the editor and its views',
	customEditors: 'Editors for kinds of files',
	taskDefinitions: 'Tasks (Extensions: Run Task…)',
	languages: 'Languages (file types for its language features)',
	grammars: 'Highlighting',
	configurationDefaults: 'Setting defaults',
	snippets: 'Snippets',
	colors: 'Colors of what it draws',
	views: 'Views',
	viewsContainers: 'Views',
	viewsWelcome: 'Views'
};

export type Support = 'full' | 'partial' | 'none';

export interface Compatibility {
	support: Support;
	/** How the extension's code runs: in the web host, not at all (it needs Node.js), or it has none. */
	code: 'web' | 'node' | 'none';
	supported: string[];
	unsupported: string[];
	summary: string;
}

/** What CreaCore can use of an extension; `node`: whether Node.js extensions can run (the desktop app). */
export function compatibility(manifest: ExtensionManifest, node = false): Compatibility {
	const code = manifest.main && (node || !manifest.browser) ? 'node' : manifest.browser ? 'web' : 'none';
	const supported: string[] = [];
	const unsupported: string[] = [];
	for (const key of Object.keys(manifest.contributes ?? {})) {
		if (key in SUPPORTED_CONTRIBUTIONS) supported.push(key);
		else unsupported.push(key);
	}
	let support: Support;
	const runs = code === 'web' || (code === 'node' && node);
	if (code === 'node' && !node) support = supported.includes('themes') ? 'partial' : 'none';
	else if (unsupported.length) support = supported.length || runs ? 'partial' : 'none';
	else support = supported.length || runs ? 'full' : 'none';
	const summary =
		code === 'node' && node
			? support === 'full'
				? 'Runs in CreaCore with Node.js.'
				: 'Runs with Node.js; some of what it adds is not supported yet.'
			: code === 'node'
			? supported.includes('themes')
				? 'Its themes work; its code needs Node.js, which extensions get in the desktop app.'
				: 'Needs Node.js, which extensions get in the desktop app. It has no web version.'
			: support === 'full'
				? code === 'web'
					? 'Runs in CreaCore (its web version).'
					: 'Works in CreaCore.'
				: support === 'partial'
					? 'Works in part: some of what it adds is not supported yet.'
					: 'Adds nothing CreaCore supports yet.';
	return { support, code, supported, unsupported, summary };
}

/** Parses JSON with comments and trailing commas, as VS Code's files allow. */
export function parseJsonc(text: string): unknown {
	let out = '';
	let i = 0;
	while (i < text.length) {
		const c = text[i]!;
		if (c === '"') {
			let j = i + 1;
			while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
			out += text.slice(i, j + 1);
			i = j + 1;
		} else if (c === '/' && text[i + 1] === '/') {
			while (i < text.length && text[i] !== '\n') i++;
		} else if (c === '/' && text[i + 1] === '*') {
			const close = text.indexOf('*/', i + 2);
			i = close < 0 ? text.length : close + 2;
		} else {
			out += c;
			i++;
		}
	}
	return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** Replaces `%key%` texts with the extension's package.nls.json translations. */
export function localize<T>(value: T, nls: Record<string, unknown> | undefined): T {
	if (!nls) return value;
	const visit = (v: unknown): unknown => {
		if (typeof v === 'string') {
			const m = /^%(.+)%$/.exec(v);
			const t = m ? nls[m[1]!] : undefined;
			return typeof t === 'string' ? t : t && typeof t === 'object' && 'message' in t ? String((t as { message: unknown }).message) : v;
		}
		if (Array.isArray(v)) return v.map(visit);
		if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, visit(x)]));
		return v;
	};
	return visit(value) as T;
}

/** "ctrl+k ctrl+t" → "Mod+K Mod+T"; unknown keys give undefined. */
export function keybinding(key: string | undefined): string | undefined {
	const strokes = key?.trim().split(/\s+/) ?? [];
	if (!strokes[0] || strokes.length > 2) return undefined;
	const out = strokes.map(stroke);
	return out.every(Boolean) ? out.join(' ') : undefined;
}

function stroke(key: string): string | undefined {
	const names: Record<string, string> = { ctrl: 'Mod', cmd: 'Mod', meta: 'Mod', shift: 'Shift', alt: 'Alt', win: 'Meta' };
	const parts = key.toLowerCase().split('+');
	const last = parts.pop();
	if (!last) return undefined;
	const mods = parts.map((p) => names[p]);
	if (mods.some((m) => !m)) return undefined;
	const code = /^\[(?:key([a-z])|digit(\d)|(f\d+))\]$/.exec(last);
	if (code) return [...new Set(mods), (code[1] ?? code[2] ?? code[3])!.toUpperCase()].join('+');
	const keyName = last.length === 1 ? last.toUpperCase() : /^f\d+$/.test(last) ? last.toUpperCase() : ({ enter: 'Enter', escape: 'Escape', tab: 'Tab', space: 'Space', backspace: 'Backspace', delete: 'Delete', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown' } as Record<string, string>)[last];
	return keyName ? [...new Set(mods), keyName].join('+') : undefined;
}

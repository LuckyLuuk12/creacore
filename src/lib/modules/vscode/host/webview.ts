/**
 * The page of a webview: an extension's HTML with a small script in front
 * of it that gives it `acquireVsCodeApi()`, the theme's colors as VS Code
 * names them, and links that open outside. It runs in a sandboxed frame.
 */
import { colorIds, colorToken } from './colors';

/** `--vscode-*` values for the theme shown now. */
export function themeVariables(root: HTMLElement = document.documentElement): Record<string, string> {
	const style = getComputedStyle(root);
	const read = (token: string) => style.getPropertyValue(token).trim();
	const out: Record<string, string> = {
		'--vscode-font-family': read('--cc-font-ui') || style.fontFamily || 'sans-serif',
		'--vscode-font-size': '13px',
		'--vscode-font-weight': 'normal',
		'--vscode-editor-font-family': read('--cc-font-mono') || 'monospace',
		'--vscode-editor-font-size': '13px',
		'--vscode-editor-font-weight': 'normal'
	};
	for (const id of colorIds) {
		const value = read(colorToken(id)!);
		if (value) out[`--vscode-${id.replace(/\./g, '-')}`] = value;
	}
	return out;
}

export interface WebviewTheme {
	variables: Record<string, string>;
	kind: 'light' | 'dark';
}

function boot(id: string, theme: WebviewTheme, initial: unknown) {
	const tell = (data: object) => parent.postMessage({ ...data, webview: id }, '*');
	let state = initial;
	let taken = false;
	const paint = (t: WebviewTheme) => {
		const root = document.documentElement;
		for (const [name, value] of Object.entries(t.variables)) root.style.setProperty(name, value);
		root.style.colorScheme = t.kind;
		const body = document.body;
		if (!body) return;
		body.classList.remove('vscode-light', 'vscode-dark');
		body.classList.add(`vscode-${t.kind}`);
		body.dataset.vscodeThemeKind = `vscode-${t.kind}`;
	};
	const api = Object.freeze({
		postMessage: (message: unknown) => tell({ message }),
		getState: () => state,
		setState: (value: unknown) => {
			state = value;
			tell({ state: value });
			return value;
		}
	});
	(window as unknown as Record<string, unknown>).acquireVsCodeApi = () => {
		if (taken) throw new Error('An instance of the VS Code API has already been acquired');
		taken = true;
		return api;
	};
	paint(theme);
	window.addEventListener('message', (event) => {
		const next = (event.data as { ccTheme?: WebviewTheme } | null)?.ccTheme;
		if (!next || event.source !== parent) return;
		event.stopImmediatePropagation();
		theme = next;
		paint(next);
	});
	document.addEventListener('DOMContentLoaded', () => {
		paint(theme);
		tell({ ready: true });
	});
	window.addEventListener('keydown', (event) => {
		if (event.defaultPrevented || !(event.ctrlKey || event.metaKey || /^F\d+$/.test(event.key))) return;
		const { key, code, ctrlKey, metaKey, shiftKey, altKey } = event;
		// A text field undoes for itself.
		const field = (event.target as Element | null)?.closest?.('input, textarea, [contenteditable]:not([contenteditable="false"])');
		if (field && /^[zy]$/i.test(key)) return;
		// The web view would save or print the page.
		if (/^[sp]$/i.test(key)) event.preventDefault();
		tell({ key: { key, code, ctrlKey, metaKey, shiftKey, altKey } });
	});
	document.addEventListener('click', (event) => {
		const link = (event.target as Element | null)?.closest?.('a[href]');
		const href = link?.getAttribute('href') ?? '';
		if (event.defaultPrevented || !/^(https?|mailto|command):/i.test(href)) return;
		event.preventDefault();
		tell({ open: href });
	});
}

const BASE_STYLE = 'html{background:transparent;color:var(--vscode-foreground)}body{margin:0;padding:0 20px;font:var(--vscode-font-weight) var(--vscode-font-size)/1.4 var(--vscode-font-family)}a{color:var(--vscode-textLink-foreground)}code{font-family:var(--vscode-editor-font-family)}';

/** `scripts` off: only the script in front runs, whatever the page holds. */
export function webviewPage(id: string, html: string, options: { scripts: boolean; theme: WebviewTheme; state?: unknown }): string {
	const nonce = crypto.randomUUID().replace(/-/g, '');
	// In a script element, "<" could end it early.
	const json = (value: unknown) => JSON.stringify(value ?? null).replace(/</g, '\\u003c');
	const script = `(${boot.toString().replace(/<\//g, '<\\/')})(${json(id)},${json(options.theme)},${json(options.state)})`;
	const policy = options.scripts ? '' : `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${nonce}'">`;
	const front = `${policy}<style>${BASE_STYLE}</style><script nonce="${nonce}">${script}</script>`;
	// Before everything else: a policy in the extension's page does not reach back to it.
	const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '<!DOCTYPE html>';
	return `${doctype}${front}${html.replace(/^\s*<!doctype[^>]*>/i, '')}`;
}

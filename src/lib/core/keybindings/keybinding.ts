/**
 * Keybinding parsing, normalisation and formatting.
 *
 * Canonical form: lowercase modifiers in fixed order followed by the key,
 * joined by `+`, e.g. `ctrl+shift+p`, `alt+f4`, `escape`. `Mod` in a
 * user-facing definition means Cmd on macOS and Ctrl elsewhere.
 *
 * Letters and digits are matched by physical key (`KeyboardEvent.code`) so a
 * binding does not change when Shift alters the produced character. Two keys
 * after each other (`Ctrl+K Ctrl+S`) are separated by a space.
 */

const MODIFIER_ORDER = ['ctrl', 'shift', 'alt', 'meta'] as const;
type Modifier = (typeof MODIFIER_ORDER)[number];

const MODIFIER_ALIASES: Record<string, Modifier | 'mod'> = {
	ctrl: 'ctrl',
	control: 'ctrl',
	shift: 'shift',
	alt: 'alt',
	option: 'alt',
	opt: 'alt',
	meta: 'meta',
	cmd: 'meta',
	command: 'meta',
	super: 'meta',
	win: 'meta',
	mod: 'mod'
};

const KEY_ALIASES: Record<string, string> = {
	esc: 'escape',
	return: 'enter',
	del: 'delete',
	ins: 'insert',
	space: 'space',
	' ': 'space',
	up: 'arrowup',
	down: 'arrowdown',
	left: 'arrowleft',
	right: 'arrowright',
	pgup: 'pageup',
	pgdn: 'pagedown',
	plus: '=',
	comma: ',',
	period: '.',
	slash: '/',
	backquote: '`'
};

export class KeybindingParseError extends Error {
	constructor(message: string, readonly input: string) {
		super(`${message}: "${input}"`);
		this.name = 'KeybindingParseError';
	}
}

/** Normalises a user-facing definition such as `Mod+Shift+P` to canonical form. */
export function normalizeKeybinding(input: string, mac: boolean): string {
	// Spaces around "+" belong to one key; other spaces separate two keys.
	const strokes = input.trim().replace(/\s*\+\s*(?=\S)/g, '+').split(/\s+/);
	if (strokes.length > 2) throw new KeybindingParseError('At most two keys after each other', input);
	return strokes.map((s) => normalizeStroke(s, mac)).join(' ');
}

function normalizeStroke(input: string, mac: boolean): string {
	const parts = input
		.trim()
		.split('+')
		.map((p) => p.trim().toLowerCase());
	// A trailing "+" (e.g. "Ctrl++") denotes the plus key.
	if (input.trim().endsWith('++')) {
		parts.splice(parts.length - 2, 2, '=');
	}
	if (parts.some((p) => p === '')) throw new KeybindingParseError('Empty key segment', input);
	const key = parts.pop();
	if (!key) throw new KeybindingParseError('Missing key', input);

	const modifiers = new Set<Modifier>();
	for (const part of parts) {
		const alias = MODIFIER_ALIASES[part];
		if (!alias) throw new KeybindingParseError(`Unknown modifier "${part}"`, input);
		modifiers.add(alias === 'mod' ? (mac ? 'meta' : 'ctrl') : alias);
	}
	if (MODIFIER_ALIASES[key]) throw new KeybindingParseError('Missing non-modifier key', input);

	const normalizedKey = KEY_ALIASES[key] ?? key;
	return [...MODIFIER_ORDER.filter((m) => modifiers.has(m)), normalizedKey].join('+');
}

/** Minimal event shape so tests need no DOM. */
export interface KeyEventLike {
	key: string;
	code: string;
	ctrlKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
	metaKey: boolean;
}

const IGNORED_KEYS = new Set(['control', 'shift', 'alt', 'meta', 'os', 'altgraph', 'capslock', 'dead', 'unidentified']);

/** Converts a keyboard event to canonical form, or null for a lone modifier. */
export function keybindingFromEvent(event: KeyEventLike): string | null {
	let key: string;
	if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3).toLowerCase();
	else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
	else if (/^Numpad[0-9]$/.test(event.code)) key = event.code.slice(6);
	else if (event.code === 'Backquote') key = '`';
	else if (event.code === 'Minus') key = '-';
	else if (event.code === 'Equal') key = '=';
	else if (event.code === 'Comma') key = ',';
	else if (event.code === 'Period') key = '.';
	else if (event.code === 'Slash') key = '/';
	else if (event.code === 'Backslash') key = '\\';
	else if (event.code === 'BracketLeft') key = '[';
	else if (event.code === 'BracketRight') key = ']';
	else if (event.code === 'Semicolon') key = ';';
	else if (event.code === 'Quote') key = "'";
	else key = event.key.toLowerCase();

	if (IGNORED_KEYS.has(key)) return null;
	key = KEY_ALIASES[key] ?? key;

	const modifiers: string[] = [];
	if (event.ctrlKey) modifiers.push('ctrl');
	if (event.shiftKey) modifiers.push('shift');
	if (event.altKey) modifiers.push('alt');
	if (event.metaKey) modifiers.push('meta');
	return [...modifiers, key].join('+');
}

const MAC_SYMBOLS: Record<string, string> = { ctrl: '⌃', shift: '⇧', alt: '⌥', meta: '⌘' };
const KEY_LABELS: Record<string, string> = {
	escape: 'Esc',
	enter: 'Enter',
	space: 'Space',
	arrowup: '↑',
	arrowdown: '↓',
	arrowleft: '←',
	arrowright: '→',
	backspace: 'Backspace',
	delete: 'Delete',
	tab: 'Tab',
	pageup: 'PgUp',
	pagedown: 'PgDn'
};

/** Formats a canonical keybinding for display, e.g. `Ctrl+Shift+P` or `⌘⇧P`. */
export function formatKeybinding(canonical: string, mac: boolean): string {
	if (canonical.includes(' ')) return canonical.split(' ').map((k) => formatKeybinding(k, mac)).join(' ');
	const parts = canonical.split('+');
	// "ctrl+=" splits into ["ctrl", "="]; a bare "+" key cannot occur because we normalise it to "=".
	const key = parts.pop() ?? '';
	const keyLabel = KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1));
	if (mac) return parts.map((m) => MAC_SYMBOLS[m] ?? m).join('') + keyLabel;
	const names: Record<string, string> = { ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt', meta: 'Win' };
	return [...parts.map((m) => names[m] ?? m), keyLabel].join('+');
}

/** True for bindings that would interfere with typing into text fields. */
export function isTypingKeybinding(canonical: string): boolean {
	// Of two keys, the first decides: it is the one that would be typed.
	const parts = canonical.split(' ')[0]!.split('+');
	const key = parts[parts.length - 1] ?? '';
	const hasCommandModifier = parts.some((p) => p === 'ctrl' || p === 'alt' || p === 'meta');
	if (hasCommandModifier) return false;
	return !/^(f\d{1,2}|escape)$/.test(key);
}

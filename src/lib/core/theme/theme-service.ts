import { Emitter } from '../events/emitter';
import { ChangeTracker } from '../events/reactive';
import { toDisposable, type Disposable } from '../lifecycle/disposable';
import { BUILTIN_THEMES } from './builtin-themes';
import { PersistedDocument } from '../persistence/persisted-document';
import type { StateStorage } from '../persistence/state-storage';

export type ColorScheme = 'light' | 'dark';

export interface ThemeDefinition {
	id: string;
	label: string;
	/** Base scheme: selects the built-in token set the theme starts from. */
	kind: ColorScheme;
	/**
	 * Token overrides applied on top of the base scheme, keyed by CSS custom
	 * property name (e.g. `--cc-accent`). The Light and Dark themes define none.
	 */
	tokens?: Readonly<Record<string, string>>;
	/** The same colours for the other scheme: where "Toggle Light/Dark" goes. */
	pair?: string;
	/** User themes are stored in the theme library and can be edited. */
	custom?: boolean;
}

/** A design token as found in the stylesheet. */
export interface ThemeToken {
	/** CSS custom property, e.g. `--cc-accent`. */
	name: string;
	category: string;
	kind: 'color' | 'length' | 'font' | 'number' | 'other';
}

interface ThemeLibraryData {
	themes: { id: string; label: string; kind: ColorScheme; tokens: Record<string, string> }[];
}

export const SYSTEM_THEME = 'system';

export interface ThemeChange {
	themeId: string;
	scheme: ColorScheme;
}

export interface ThemeEnvironment {
	/** Applies the resolved theme to the document. */
	apply(theme: ThemeDefinition): void;
	/** Current OS preference and a subscription to its changes. */
	prefersDark(): boolean;
	onPrefersDarkChange(listener: () => void): Disposable;
	/** Token values of a base scheme as defined by the stylesheets. */
	baseTokens(kind: ColorScheme): Record<string, string>;
}

/**
 * Resolves the configured theme ('system' or a theme id) to a concrete theme
 * and applies it through a ThemeEnvironment (the DOM in the app).
 */
export class ThemeService {
	#themes = new Map<string, ThemeDefinition>();
	#preference = SYSTEM_THEME;
	#current: ThemeDefinition | undefined;
	#tracker = new ChangeTracker();
	#onDidChange = new Emitter<ThemeChange>();
	#systemSubscription: Disposable;
	#library: PersistedDocument<ThemeLibraryData> | undefined;

	readonly onDidChange = this.#onDidChange.event;
	#onDidApply = new Emitter<ThemeDefinition>();
	/** Fires after every application of a theme, including live token edits. */
	readonly onDidApply = this.#onDidApply.event;

	constructor(
		private readonly env: ThemeEnvironment,
		storage?: StateStorage,
		onError?: (error: unknown, phase: 'load' | 'save') => void
	) {
		for (const theme of BUILTIN_THEMES) this.register(theme);
		this.#systemSubscription = env.onPrefersDarkChange(() => {
			if (this.#preference === SYSTEM_THEME) this.#apply();
		});
		if (storage) {
			this.#library = new PersistedDocument<ThemeLibraryData>(storage, {
				key: 'themes',
				version: 1,
				defaults: () => ({ themes: [] }),
				validate: (raw) => {
					const d = (raw ?? {}) as Partial<ThemeLibraryData>;
					const themes = Array.isArray(d.themes) ? d.themes : [];
					return {
						themes: themes
							.filter((t) => t && typeof t.id === 'string' && typeof t.label === 'string')
							.map((t) => ({
								id: t.id,
								label: t.label,
								kind: t.kind === 'light' ? 'light' : 'dark',
								tokens: sanitizeTokens(t.tokens)
							}))
					};
				},
				onError
			});
		}
	}

	/** Loads user themes from the theme library. */
	async load(): Promise<void> {
		if (!this.#library) return;
		await this.#library.load();
		for (const theme of this.#library.value.themes) {
			if (!this.#themes.has(theme.id)) this.#themes.set(theme.id, { ...theme, custom: true });
		}
		this.#tracker.notify();
		if (this.#current) this.#apply();
	}

	flush(): Promise<void> {
		return this.#library?.flush() ?? Promise.resolve();
	}

	get(themeId: string): ThemeDefinition | undefined {
		this.#tracker.track();
		return this.#themes.get(themeId);
	}

	/** Base token values of a scheme, before any theme overrides. */
	baseTokens(kind: ColorScheme): Record<string, string> {
		return this.env.baseTokens(kind);
	}

	/** Effective token values of a theme (base scheme merged with its overrides). */
	resolvedTokens(theme: ThemeDefinition): Record<string, string> {
		return { ...this.env.baseTokens(theme.kind), ...(theme.tokens ?? {}) };
	}

	/** All tokens of the design system, grouped into categories. */
	catalog(): ThemeToken[] {
		const values = this.env.baseTokens('dark');
		const rank = (c: string) => TOKEN_CATEGORY_ORDER.indexOf(c);
		return Object.keys(values)
			.map((name) => describeToken(name, values[name] ?? ''))
			.sort((a, b) => rank(a.category) - rank(b.category));
	}

	/**
	 * Creates or replaces a user theme and stores it in the library. Returns
	 * the stored definition. Ids of built-in themes cannot be used.
	 */
	saveCustom(theme: { id?: string; label: string; kind: ColorScheme; tokens: Record<string, string> }): ThemeDefinition {
		const label = theme.label.trim() || 'Untitled Theme';
		const id = theme.id ?? uniqueThemeId(label, (id) => this.#themes.has(id));
		const existing = this.#themes.get(id);
		if (existing && !existing.custom) throw new Error(`"${existing.label}" is a built-in theme and cannot be changed`);
		const definition: ThemeDefinition = { id, label, kind: theme.kind, tokens: sanitizeTokens(theme.tokens), custom: true };
		this.#themes.set(id, definition);
		this.#persist();
		if (this.#current?.id === id) this.#apply();
		this.#tracker.notify();
		return definition;
	}

	/** Changes a single token of a user theme (live, persisted with a delay). */
	setToken(themeId: string, name: string, value: string | undefined): void {
		const theme = this.#themes.get(themeId);
		if (!theme?.custom) throw new Error(`Theme "${themeId}" cannot be edited`);
		const tokens = { ...(theme.tokens ?? {}) };
		if (value === undefined || value.trim() === '') delete tokens[name];
		else tokens[name] = value.trim();
		this.saveCustom({ id: theme.id, label: theme.label, kind: theme.kind, tokens });
	}

	deleteCustom(themeId: string): void {
		const theme = this.#themes.get(themeId);
		if (!theme?.custom) return;
		this.#themes.delete(themeId);
		this.#persist();
		if (this.#current?.id === themeId) this.#apply();
		this.#tracker.notify();
	}

	#persist(): void {
		this.#library?.set({
			themes: [...this.#themes.values()]
				.filter((t) => t.custom)
				.map((t) => ({ id: t.id, label: t.label, kind: t.kind, tokens: { ...(t.tokens ?? {}) } }))
		});
	}

	register(theme: ThemeDefinition): Disposable {
		if (this.#themes.has(theme.id)) throw new Error(`Theme "${theme.id}" is already registered`);
		this.#themes.set(theme.id, theme);
		this.#tracker.notify();
		return toDisposable(() => {
			this.#themes.delete(theme.id);
			if (this.#current?.id === theme.id) this.#apply();
			this.#tracker.notify();
		});
	}

	themes(): ThemeDefinition[] {
		this.#tracker.track();
		return [...this.#themes.values()];
	}

	get preference(): string {
		this.#tracker.track();
		return this.#preference;
	}

	get current(): ThemeDefinition {
		this.#tracker.track();
		return this.#current ?? this.#resolve();
	}

	/** The theme to go to when switching between light and dark. */
	get opposite(): string {
		const { pair, kind } = this.current;
		return pair && this.#themes.has(pair) ? pair : kind === 'dark' ? 'light' : 'dark';
	}

	setPreference(themeId: string): void {
		this.#preference = themeId === SYSTEM_THEME || this.#themes.has(themeId) ? themeId : SYSTEM_THEME;
		this.#apply();
	}

	#resolve(): ThemeDefinition {
		if (this.#preference !== SYSTEM_THEME) {
			const theme = this.#themes.get(this.#preference);
			if (theme) return theme;
		}
		return this.#themes.get(this.env.prefersDark() ? 'dark' : 'light')!;
	}

	#apply(): void {
		const next = this.#resolve();
		const changed = next.id !== this.#current?.id || next.kind !== this.#current?.kind;
		this.#current = next;
		this.env.apply(next);
		this.#tracker.notify();
		this.#onDidApply.fire(next);
		if (changed) this.#onDidChange.fire({ themeId: next.id, scheme: next.kind });
	}

	dispose(): void {
		this.#systemSubscription.dispose();
	}
}

/** ThemeEnvironment backed by the document root and `prefers-color-scheme`. */
export function createDomThemeEnvironment(root: HTMLElement = document.documentElement): ThemeEnvironment {
	const query = window.matchMedia('(prefers-color-scheme: dark)');
	let applied: string[] = [];
	return {
		apply(theme) {
			root.dataset.theme = theme.kind;
			root.dataset.themeId = theme.id;
			for (const name of applied) root.style.removeProperty(name);
			applied = [];
			for (const [name, value] of Object.entries(theme.tokens ?? {})) {
				root.style.setProperty(name, value);
				applied.push(name);
			}
		},
		prefersDark: () => query.matches,
		baseTokens: (kind) => readStylesheetTokens(kind),
		onPrefersDarkChange(listener) {
			query.addEventListener('change', listener);
			return toDisposable(() => query.removeEventListener('change', listener));
		}
	};
}

/** Keeps only `--cc-*` keys with non-empty string values. */
function sanitizeTokens(raw: unknown): Record<string, string> {
	const tokens: Record<string, string> = {};
	if (!raw || typeof raw !== 'object') return tokens;
	for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
		const key = name.startsWith('--') ? name : `--cc-${name}`;
		if (/^--cc-[a-z0-9-]+$/.test(key) && typeof value === 'string' && value.trim()) tokens[key] = value.trim();
	}
	return tokens;
}

function uniqueThemeId(label: string, taken: (id: string) => boolean): string {
	const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'theme';
	let id = `user.${slug}`;
	for (let i = 2; taken(id); i++) id = `user.${slug}-${i}`;
	return id;
}

const TOKEN_CATEGORIES: [RegExp, string][] = [
	[/^--cc-bg-/, 'Backgrounds'],
	[/^--cc-fg/, 'Text'],
	[/^--cc-(border|focus)/, 'Borders'],
	[/^--cc-accent/, 'Accent'],
	[/^--cc-(info|success|warning|danger)/, 'Status Colors'],
	[/^--cc-git-/, 'Source Control'],
	[/^--cc-(syntax|editor)-/, 'Code Editor'],
	[/^--cc-(shadow|scrollbar|backdrop)/, 'Effects'],
	[/^--cc-(font|line-height)/, 'Typography'],
	[/^--cc-space/, 'Spacing'],
	[/^--cc-(radius|border-width)/, 'Shape'],
	[/^--cc-size/, 'Sizes'],
	[/^--cc-(z|duration)/, 'Behavior']
];

/** Display order of token categories (colors first). */
export const TOKEN_CATEGORY_ORDER = [...TOKEN_CATEGORIES.map(([, c]) => c), 'Other'];

export function describeToken(name: string, value: string): ThemeToken {
	const category = TOKEN_CATEGORIES.find(([re]) => re.test(name))?.[1] ?? 'Other';
	const v = value.trim();
	let kind: ThemeToken['kind'] = 'other';
	if (name.startsWith('--cc-font-') && !/size|weight/.test(name)) kind = 'font';
	else if (/^-?\d*\.?\d+(px|em|rem|%|ms|s)$/.test(v)) kind = 'length';
	else if (/^-?\d*\.?\d+$/.test(v)) kind = 'number';
	else if (/^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/.test(v)) kind = 'color';
	return { name, category, kind };
}

/**
 * Reads `--cc-*` values from same-origin stylesheets as they apply to a
 * scheme: rules for plain `:root` first, then `:root[data-theme=kind]`.
 */
function readStylesheetTokens(kind: ColorScheme): Record<string, string> {
	const result: Record<string, string> = {};
	const matches = (selector: string) => {
		const s = selector.replace(/\s+/g, '').replace(/'/g, '"');
		return s === ':root' || s === `:root[data-theme="${kind}"]`;
	};
	const visit = (rules: CSSRuleList) => {
		for (const rule of Array.from(rules)) {
			if (rule instanceof CSSStyleRule && rule.selectorText.split(',').some(matches)) {
				for (const name of Array.from(rule.style)) {
					if (name.startsWith('--cc-')) result[name] = rule.style.getPropertyValue(name).trim();
				}
			} else if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules) {
				visit((rule as CSSGroupingRule).cssRules);
			}
		}
	};
	for (const sheet of Array.from(document.styleSheets)) {
		try {
			visit(sheet.cssRules);
		} catch {
			// Cross-origin stylesheet: not ours.
		}
	}
	return result;
}

/**
 * The language of the interface. The source stays in plain English: the build
 * (scripts/i18n/transform.ts) puts `t()` around the texts people see, and
 * each language is a file from the English text to its own (`locales/`). What
 * a language lacks shows in English. See docs/decisions/0071.
 *
 * The language is loaded before the app (src/hooks.client.ts), so `t()` also
 * works for texts that are made once, when a file loads. Another language
 * therefore takes a reload.
 */
export const LANGUAGES = {
	en: 'English',
	nl: 'Nederlands',
	fr: 'Français',
	de: 'Deutsch',
	es: 'Español'
} as const;

export type Language = keyof typeof LANGUAGES;
/** What the person chose: a language, or that of the device. */
export type LanguageChoice = Language | 'auto';

const KEY = 'creacore.language';
/** Set when chosen on the website while the app was not running; the app takes it over. */
const CHOSEN = 'creacore.language.chosen';

let current: Language = 'en';
let texts: Record<string, string> | undefined;
let english: Map<string, string> | undefined;
let plural: Intl.PluralRules | undefined;

const isLanguage = (value: unknown): value is Language => typeof value === 'string' && Object.hasOwn(LANGUAGES, value);
export const isChoice = (value: unknown): value is LanguageChoice => value === 'auto' || isLanguage(value);

/** The first language of the device or browser that CreaCore has. */
export function detectLanguage(wanted: readonly string[] = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language])): Language {
	for (const tag of wanted) {
		const base = tag.toLowerCase().split('-')[0];
		if (isLanguage(base)) return base;
	}
	return 'en';
}

export const resolveLanguage = (choice: LanguageChoice): Language => (choice === 'auto' ? detectLanguage() : choice);

/** The choice as last known; the setting itself loads too late for the first texts. */
export function storedChoice(): LanguageChoice {
	try {
		const value = localStorage.getItem(KEY);
		return isChoice(value) ? value : 'auto';
	} catch {
		return 'auto';
	}
}

/** Remembers the choice for the next load. False when this browser keeps nothing. */
export function storeChoice(choice: LanguageChoice, onWebsite = false): boolean {
	try {
		localStorage.setItem(KEY, choice);
		if (onWebsite) localStorage.setItem(CHOSEN, choice);
		return localStorage.getItem(KEY) === choice;
	} catch {
		return false;
	}
}

/** The choice made on the website since the app last ran, once. */
export function takeWebsiteChoice(): LanguageChoice | undefined {
	try {
		const value = localStorage.getItem(CHOSEN);
		localStorage.removeItem(CHOSEN);
		return isChoice(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

const files = import.meta.glob<Record<string, string>>('./locales/*.json', { import: 'default' });

export async function loadLanguage(language: Language): Promise<void> {
	const load = files[`./locales/${language}.json`];
	try {
		setTexts(language, load ? await load() : undefined);
	} catch {
		// Without its file the interface is in English.
		setTexts('en', undefined);
	}
	if (typeof document !== 'undefined') document.documentElement.lang = current;
}

export function setTexts(language: Language, entries: Record<string, string> | undefined): void {
	current = language;
	texts = entries;
	english = undefined;
	plural = entries && new Intl.PluralRules(language);
}

export const language = (): Language => current;

/** For dates and numbers: this language with the region of the device, such as nl-BE, or en-NL for English in the Netherlands. */
export function locale(): string | undefined {
	if (typeof navigator === 'undefined') return undefined;
	const own = navigator.languages?.find((l) => l.toLowerCase().split('-')[0] === current);
	const region = /-([A-Z]{2})\b/.exec(navigator.language ?? '')?.[1];
	return own ?? (region ? `${current}-${region}` : current);
}

/**
 * The text in the chosen language. `{0}` stands for the first value, and so
 * on. A translation can have two forms, `{0} bestand || {0} bestanden`: the
 * first value that is a number picks one.
 */
export function t(text: string, ...values: unknown[]): string {
	let found = (texts && Object.hasOwn(texts, text) && texts[text]) || text;
	if (!values.length) return found;
	if (plural && found.includes(' || ')) {
		const forms = found.split(' || ');
		const n = values.find((v) => typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)));
		found = (plural.select(Number(n ?? 2)) === 'one' ? forms[0] : forms[1])!;
	}
	return found.replace(/\{(\d+)\}/g, (all, i: string) => (Number(i) < values.length ? String(values[Number(i)] ?? '') : all));
}

/** The English text behind a translated one, so that searching works in both. */
export function inEnglish(text: string): string {
	if (!texts) return text;
	english ??= new Map(Object.entries(texts).map(([key, value]) => [value, key]));
	return english.get(text) ?? text;
}

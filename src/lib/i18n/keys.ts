import { language, type Language } from './index.ts';

/** What keyboards in each language call the keys that are not called the same in English. */
const NAMES: Partial<Record<Language, Record<string, string>>> = {
	nl: { Space: 'Spatie' },
	de: { Ctrl: 'Strg', Shift: 'Umschalt', Enter: 'Eingabe', Space: 'Leertaste', Delete: 'Entf', Del: 'Entf', Home: 'Pos1', End: 'Ende', PgUp: 'Bild↑', PgDn: 'Bild↓', Up: '↑', Down: '↓', Left: '←', Right: '→' },
	fr: { Shift: 'Maj', Enter: 'Entrée', Space: 'Espace', Delete: 'Suppr', Del: 'Suppr', Home: 'Début', End: 'Fin', PgUp: 'Pg préc', PgDn: 'Pg suiv', Up: '↑', Down: '↓', Left: '←', Right: '→' },
	es: { Shift: 'Mayús', Enter: 'Intro', Space: 'Espacio', Delete: 'Supr', Del: 'Supr', Home: 'Inicio', End: 'Fin', PgUp: 'Re Pág', PgDn: 'Av Pág', Up: '↑', Down: '↓', Left: '←', Right: '→' }
};

/** `Ctrl+Shift+P` with the names on the keyboard of the person: only to show, never to look a shortcut up. */
export function keyNames(shortcut: string): string {
	const names = NAMES[language()];
	return names ? shortcut.replace(/[A-Za-z]{2,}/g, (key) => (Object.hasOwn(names, key) ? names[key]! : key)) : shortcut;
}

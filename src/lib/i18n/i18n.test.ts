import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { detectLanguage, inEnglish, LANGUAGES, setTexts, t } from './index.ts';
import { keyNames } from './keys.ts';

afterEach(() => setTexts('en', undefined));

describe('t', () => {
	it('gives the English text when there is no other', () => {
		expect(t('Open')).toBe('Open');
		setTexts('nl', { Close: 'Sluiten' });
		expect(t('Open {0}', 'a.txt')).toBe('Open a.txt');
		expect(t('toString')).toBe('toString');
	});
	it('fills in values, also in another order, and leaves other braces alone', () => {
		setTexts('nl', { '{0} of {1}': '{1}: {0}', 'Name {n}': 'Naam {n}' });
		expect(t('{0} of {1}', 1, 'b')).toBe('b: 1');
		expect(t('Name {n}', 4)).toBe('Naam {n}');
		expect(t('{0} of {1}', '{1}', 'x')).toBe('x: {1}');
	});
	it('picks one or several by the first number', () => {
		setTexts('nl', { '{0} has {1} file{2}': '{0} heeft {1} bestand || {0} heeft {1} bestanden' });
		expect(t('{0} has {1} file{2}', 'a', 1, '')).toBe('a heeft 1 bestand');
		expect(t('{0} has {1} file{2}', 'a', 3, 's')).toBe('a heeft 3 bestanden');
		expect(t('{0} has {1} file{2}', 'a', '1', '')).toBe('a heeft 1 bestand');
	});
	it('finds the English text again', () => {
		setTexts('nl', { Close: 'Sluiten' });
		expect(inEnglish('Sluiten')).toBe('Close');
		expect(inEnglish('Iets')).toBe('Iets');
	});
});

it('takes the first language of the device that there is', () => {
	expect(detectLanguage(['ja-JP', 'nl-BE', 'en'])).toBe('nl');
	expect(detectLanguage(['DE'])).toBe('de');
	expect(detectLanguage(['ja'])).toBe('en');
	expect(detectLanguage([])).toBe('en');
});

describe.each(Object.keys(LANGUAGES).filter((l) => l !== 'en'))('the texts in %s', (language) => {
	const texts = Object.entries(JSON.parse(readFileSync(`src/lib/i18n/locales/${language}.json`, 'utf8')) as Record<string, string>);
	const places = (text: string): string[] => text.match(/\{\d+\}|\{\{.*?\}\}/g) ?? [];

	it('use only values that are there, and have no em dashes', () => {
		expect(texts.filter(([english, own]) => !own.trim() || own.includes('\u2014') || places(own).some((p) => !places(english).includes(p)))).toEqual([]);
	});
	it('have at most two forms, and a number to choose by', () => {
		expect(texts.filter(([english, own]) => own.includes(' || ') && (own.split(' || ').length !== 2 || !places(english).length))).toEqual([]);
	});
	it('keep the spaces and line ends around a text', () => {
		const edges = (s: string) => [/^\s*/.exec(s)![0], /\s*$/.exec(s)![0]].join('|');
		expect(texts.filter(([english, own]) => edges(english) !== edges(own))).toEqual([]);
	});
});

it('shows the names on the keyboard of each language', () => {
	expect(keyNames('Ctrl+Shift+P')).toBe('Ctrl+Shift+P');
	setTexts('de', {});
	expect(keyNames('Ctrl+Shift+Delete Ctrl+S')).toBe('Strg+Umschalt+Entf Strg+S');
	setTexts('fr', {});
	expect(keyNames('Shift+A')).toBe('Maj+A');
});

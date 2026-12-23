import { fuzzyMatch } from './fuzzy.ts';

/** One part of a thing that is searched, with how much a match in it counts. */
export interface Field {
	text: string;
	weight: number;
	/** Also found with typing mistakes and left out letters. */
	fuzzy?: boolean;
}

export const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

/** How many letters may be wrong, by the length of what was typed. */
const allowed = (word: string) => (word.length < 4 ? 0 : word.length < 8 ? 1 : 2);

/** Fewest changes that turn `word` into the start of `target`; swapped neighbours count as one. */
function distanceToStart(word: string, target: string): number {
	let before: number[] = [];
	let last = Array.from({ length: target.length + 1 }, (_, j) => j);
	for (let i = 1; i <= word.length; i++) {
		const row = [i];
		for (let j = 1; j <= target.length; j++) {
			const same = word[i - 1] === target[j - 1];
			row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1));
			if (i > 1 && j > 1 && word[i - 1] === target[j - 2] && word[i - 2] === target[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1);
		}
		before = last;
		last = row;
	}
	return Math.min(...last);
}

/** Ranges of `text` that look like `word`: a word of it with a mistake, or its letters close together. */
function similar(word: string, text: string): [number, number][] {
	const most = allowed(word);
	if (most) {
		for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
			// The first letter is seldom wrong; without this rule short words match anything.
			if (match[0][0]!.toLowerCase() !== word[0]) continue;
			if (distanceToStart(word, match[0].toLowerCase()) <= most) return [[match.index, match.index + match[0].length]];
		}
	}
	if (word.length < 3) return [];
	const indices = fuzzyMatch(word, text)?.indices;
	if (!indices || indices.at(-1)! - indices[0]! > word.length * 2 || (indices[0]! > 0 && /[\p{L}\p{N}]/u.test(text[indices[0]! - 1]!))) return [];
	return indices.map((i) => [i, i + 1]);
}

/** How well `fields` match every word, or undefined when a word is nowhere in them. */
function score(words: string[], fields: Field[], fuzzy: boolean): number | undefined {
	let total = 0;
	for (const word of words) {
		let best = 0;
		for (const { text, weight, fuzzy: loose } of fields) {
			const at = text.toLowerCase().indexOf(word);
			if (at >= 0) best = Math.max(best, weight * (at === 0 ? 1.5 : /[\p{L}\p{N}]/u.test(text[at - 1]!) ? 0.7 : 1.2));
			else if (fuzzy && loose && similar(word, text).length) best = Math.max(best, weight * 0.3);
		}
		if (!best) return undefined;
		total += best;
	}
	return total;
}

/**
 * Finds things by words in any order. Only when nothing has them as typed,
 * things that look like them are found too. Best matches first.
 */
export function searchWords<T>(query: string, items: readonly T[], fieldsOf: (item: T) => Field[]): { items: T[]; fuzzy: boolean } {
	const words = wordsOf(query);
	if (!words.length) return { items: [...items], fuzzy: false };
	for (const fuzzy of [false, true]) {
		const found = items.map((item) => ({ item, score: score(words, fieldsOf(item), fuzzy) })).filter((f) => f.score !== undefined);
		if (found.length) return { items: found.sort((a, b) => b.score! - a.score!).map((f) => f.item), fuzzy };
	}
	return { items: [], fuzzy: true };
}

/** Splits `text` where the words of a query are in it, to highlight them. */
export function markWords(query: string, text: string, fuzzy = false): { text: string; match: boolean }[] {
	const marked = new Array<boolean>(text.length).fill(false);
	const lower = text.toLowerCase();
	for (const word of wordsOf(query)) {
		let at = lower.indexOf(word);
		if (at < 0 && fuzzy) for (const [from, to] of similar(word, text)) marked.fill(true, from, to);
		for (; at >= 0; at = lower.indexOf(word, at + word.length)) marked.fill(true, at, at + word.length);
	}
	const parts: { text: string; match: boolean }[] = [];
	for (let i = 0; i < text.length; i++) {
		const last = parts.at(-1);
		if (last && last.match === marked[i]) last.text += text[i];
		else parts.push({ text: text[i]!, match: marked[i]! });
	}
	return parts;
}

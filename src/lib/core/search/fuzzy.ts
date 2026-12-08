/**
 * Small fuzzy matcher for the command palette: characters of the query must
 * appear in order. Matches at word starts and consecutive runs score higher.
 * Returns matched indices for highlighting.
 */
export interface FuzzyMatch {
	score: number;
	indices: number[];
}

export function fuzzyMatch(query: string, target: string): FuzzyMatch | null {
	const q = query.trim().toLowerCase();
	if (!q) return { score: 0, indices: [] };
	const t = target.toLowerCase();

	// Fast path: contiguous substring match.
	const direct = t.indexOf(q);
	if (direct >= 0) {
		const atWordStart = direct === 0 || /[\s:._\-/]/.test(t[direct - 1]!);
		return {
			score: 1000 - direct + (atWordStart ? 200 : 0) - (t.length - q.length) * 0.5,
			indices: Array.from({ length: q.length }, (_, i) => direct + i)
		};
	}

	const indices: number[] = [];
	let score = 0;
	let ti = 0;
	let previous = -2;
	for (const ch of q) {
		if (ch === ' ') continue;
		let found = -1;
		for (; ti < t.length; ti++) {
			if (t[ti] === ch) {
				found = ti;
				break;
			}
		}
		if (found < 0) return null;
		const wordStart = found === 0 || /[\s:._\-/]/.test(t[found - 1]!) || (target[found] !== t[found] && found > 0);
		score += wordStart ? 15 : 1;
		if (found === previous + 1) score += 8;
		indices.push(found);
		previous = found;
		ti = found + 1;
	}
	return { score: score - t.length * 0.1, indices };
}

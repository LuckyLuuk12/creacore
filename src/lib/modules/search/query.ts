/**
 * Find in Files without the UI: building the expression, matching a text line
 * by line, and replacing. The native search (project/search.rs) follows the
 * same rules and result shape.
 */
import { escapeRegExp } from '#lib/core/text/escape-reg-exp.ts';

export interface SearchQuery {
	pattern: string;
	regex: boolean;
	matchCase: boolean;
	wholeWord: boolean;
}

/** One match. Lines and columns are zero-based; columns count UTF-16 units. */
export interface TextMatch {
	line: number;
	start: number;
	end: number;
	/** The line, or the part of a long line around the match. */
	preview: string;
	/** Where `preview` starts in the line. */
	offset: number;
	text: string;
}

const BEFORE = 60;
const SHOWN = 300;
const WORD = /[\p{L}\p{N}_]/u;

/** Throws a SyntaxError for an invalid regular expression. */
export function toRegExp(query: SearchQuery, flags = 'g'): RegExp {
	const source = query.regex ? query.pattern : escapeRegExp(query.pattern);
	return new RegExp(source, `${flags}u${query.matchCase ? '' : 'i'}`);
}

function isWholeWord(line: string, start: number, end: number): boolean {
	return !WORD.test([...line.slice(Math.max(0, start - 2), start)].pop() ?? '') && !WORD.test([...line.slice(end, end + 2)][0] ?? '');
}

export function searchText(text: string, query: SearchQuery, limit: number): TextMatch[] {
	const re = toRegExp(query);
	const out: TextMatch[] = [];
	const lines = text.split('\n');
	for (let number = 0; number < lines.length; number++) {
		const line = lines[number]!.replace(/\r$/, '');
		for (const m of line.matchAll(re)) {
			if (out.length >= limit) return out;
			if (!m[0]) continue;
			const end = m.index + m[0].length;
			if (query.wholeWord && !isWholeWord(line, m.index, end)) continue;
			const offset = line.length <= SHOWN ? 0 : Math.max(0, m.index - BEFORE);
			out.push({ line: number, start: m.index, end, preview: line.slice(offset, offset + SHOWN), offset, text: m[0] });
		}
	}
	return out;
}

/** What replaces `match` in its line. In regular expressions, $1 and $<name> stand for groups. */
export function replacementFor(line: string, match: TextMatch, query: SearchQuery, replacement: string): string {
	if (!query.regex) return replacement;
	try {
		// Matched again at its place in the line, so that context such as \b still counts.
		const re = toRegExp(query, 'y');
		re.lastIndex = match.start;
		const m = re.exec(line);
		if (!m || m[0] !== match.text) return replacement;
		return replacement.replace(/\$(\$|&|\d{1,2}|<([^>]*)>)/g, (whole, key: string, name?: string) => {
			if (key === '$') return '$';
			if (key === '&') return m[0];
			if (name !== undefined) return m.groups?.[name] ?? '';
			return Number(key) < m.length ? (m[Number(key)] ?? '') : whole;
		});
	} catch {
		return replacement;
	}
}

/**
 * Replaces matches in a text and keeps its line breaks. Undefined when the
 * text is no longer what was searched (a match is not where it was).
 */
export function replaceMatches(text: string, matches: TextMatch[], query: SearchQuery, replacement: string): string | undefined {
	const starts = [0];
	for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
	const sorted = [...matches].sort((a, b) => a.line - b.line || a.start - b.start);
	let out = '';
	let done = 0;
	for (const match of sorted) {
		const start = starts[match.line];
		if (start === undefined) return undefined;
		const line = text.slice(start, match.line + 1 < starts.length ? starts[match.line + 1]! - 1 : undefined).replace(/\r$/, '');
		if (line.slice(match.start, match.end) !== match.text) return undefined;
		out += text.slice(done, start + match.start) + replacementFor(line, match, query, replacement);
		done = start + match.end;
	}
	return out + text.slice(done);
}

/** "*.ts, src" as glob patterns; a plain name or folder also covers what is inside it. */
export function filePatterns(input: string): string[] {
	return input
		.split(/,(?![^{]*})/)
		.map((p) => p.trim().replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/$/, ''))
		.filter(Boolean)
		.flatMap((p) => (/[*?[{]/.test(p) ? [p] : [p, `**/${p}/**`, `${p}/**`, `**/${p}`]));
}

/** Whether a root-relative path matches one of `patterns` (as globset does: on the path or the name). */
export function pathMatcher(patterns: string[]): (path: string) => boolean {
	const list = patterns.map(globRegExp);
	return (path) => {
		const name = path.slice(path.lastIndexOf('/') + 1);
		return list.some((re) => re.test(path) || re.test(name));
	};
}

function globRegExp(glob: string): RegExp {
	let source = '';
	for (let i = 0; i < glob.length; i++) {
		const c = glob[i]!;
		if (glob.startsWith('**/', i)) {
			source += '(?:.*/)?';
			i += 2;
		} else if (c === '*') {
			source += '.*';
			if (glob[i + 1] === '*') i++;
		} else if (c === '?') source += '.';
		else if (c === '{') source += '(?:';
		else if (c === '}') source += ')';
		else if (c === ',') source += '|';
		else source += escapeRegExp(c);
	}
	return new RegExp(`^${source}$`);
}

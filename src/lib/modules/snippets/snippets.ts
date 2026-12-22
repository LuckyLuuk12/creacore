/** The user's own pieces of code, in the format of VS Code's snippet files. */

export interface Snippet {
	name: string;
	/** What to type to get it. */
	prefix: string;
	body: string;
	description?: string;
	/** Language ids or file extensions, separated by commas; empty: every file. */
	scope?: string;
}

/** Names of languages as VS Code writes them, by the extensions they stand for. */
const LANGUAGES: Record<string, string[]> = {
	typescript: ['ts', 'mts', 'cts'],
	typescriptreact: ['tsx'],
	javascript: ['js', 'mjs', 'cjs'],
	javascriptreact: ['jsx'],
	markdown: ['md', 'markdown', 'mdx'],
	python: ['py', 'pyw'],
	rust: ['rs'],
	csharp: ['cs'],
	cpp: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'h'],
	c: ['c', 'h'],
	ruby: ['rb'],
	kotlin: ['kt', 'kts'],
	yaml: ['yaml', 'yml'],
	html: ['html', 'htm'],
	json: ['json', 'jsonc'],
	jsonc: ['json', 'jsonc'],
	shellscript: ['sh', 'bash', 'zsh'],
	powershell: ['ps1', 'psm1'],
	bat: ['bat', 'cmd'],
	plaintext: ['txt']
};

export function fits(snippet: Snippet, path: string): boolean {
	const scopes = (snippet.scope ?? '').split(',').map((s) => s.trim().toLowerCase().replace(/^\./, '')).filter(Boolean);
	const ext = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
	return !scopes.length || scopes.some((s) => s === ext || LANGUAGES[s]?.includes(ext));
}

/** Removes comments and trailing commas, which VS Code allows in these files. */
export function cleanJson(text: string): string {
	return text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string?: string) => string ?? '').replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string?: string) => string ?? '');
}

/** Reads a `.code-snippets` file or a language's snippet file. `scope` is for the latter. */
export function parseSnippets(value: unknown, scope?: string): Snippet[] {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
	return Object.entries(value).flatMap(([name, raw]) => {
		const s = (raw ?? {}) as { prefix?: unknown; body?: unknown; description?: unknown; scope?: unknown };
		const body = Array.isArray(s.body) ? s.body.join('\n') : s.body;
		if (typeof body !== 'string') return [];
		const prefixes = (Array.isArray(s.prefix) ? s.prefix : [s.prefix]).filter((p): p is string => typeof p === 'string' && !!p);
		return (prefixes.length ? prefixes : [name]).map((prefix) => ({
			name,
			prefix,
			body,
			...(typeof s.description === 'string' ? { description: s.description } : {}),
			...(typeof s.scope === 'string' ? { scope: s.scope } : scope ? { scope } : {})
		}));
	});
}

/** One name per snippet: one with several prefixes is read as several of the same name. */
export function withOwnNames(snippets: readonly Snippet[]): Snippet[] {
	const seen = new Set<string>();
	return snippets.map((s) => {
		let name = s.name;
		for (let n = 1; seen.has(name); n++) name = n === 1 ? `${s.name} (${s.prefix})` : `${s.name} (${s.prefix} ${n})`;
		seen.add(name);
		return name === s.name ? s : { ...s, name };
	});
}

export function toStored(snippets: readonly Snippet[]): Record<string, Omit<Snippet, 'name'>> {
	return Object.fromEntries(snippets.map(({ name, ...rest }) => [name, rest]));
}

/** Text as a snippet body: what snippets give a meaning is escaped, and shared indentation goes. */
export function bodyFrom(text: string): string {
	const lines = text.replace(/\r\n/g, '\n').split('\n');
	const indents = lines.slice(1).filter((l) => l.trim()).concat(/^\s/.test(lines[0]!) && lines[0]!.trim() ? [lines[0]!] : []).map((l) => /^[ \t]*/.exec(l)![0]);
	let shared = indents[0] ?? '';
	for (const i of indents) while (!i.startsWith(shared)) shared = shared.slice(0, -1);
	return lines.map((l) => (l.startsWith(shared) ? l.slice(shared.length) : l)).join('\n').replace(/[\\$}]/g, '\\$&');
}

import { escapeRegExp } from '#lib/core/text/escape-reg-exp.ts';

/**
 * VS Code style glob patterns (`**​/*.{ts,tsx}`, `src/**`, `?`, `[abc]`) as
 * regular expressions over paths with forward slashes.
 */
const cache = new Map<string, RegExp>();

export function globToRegExp(glob: string): RegExp {
	const cached = cache.get(glob);
	if (cached) return cached;
	let re = '';
	let braces = 0;
	for (let i = 0; i < glob.length; i++) {
		const c = glob[i]!;
		if (c === '*') {
			if (glob[i + 1] === '*') {
				// "**/" matches any number of folders, "**" at the end anything.
				i++;
				if (glob[i + 1] === '/') {
					i++;
					re += '(?:[^/]*/)*';
				} else re += '.*';
			} else re += '[^/]*';
		} else if (c === '?') re += '[^/]';
		else if (c === '{') {
			braces++;
			re += '(?:';
		} else if (c === '}' && braces) {
			braces--;
			re += ')';
		} else if (c === ',' && braces) re += '|';
		else if (c === '[') {
			const end = glob.indexOf(']', i + 1);
			if (end < 0) re += '\\[';
			else {
				re += `[${glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
				i = end;
			}
		} else if (c === '\\' || c === '/') re += '/';
		else re += escapeRegExp(c);
	}
	const result = new RegExp(`^${re}$`, 'i');
	cache.set(glob, result);
	return result;
}

const slashes = (p: string) => p.replace(/\\/g, '/');

/**
 * Whether a file matches a pattern. A pattern without a folder part
 * ("*.ts") matches the file name anywhere, as VS Code's selectors do; with
 * a base folder it matches the path relative to it.
 */
export function matchGlob(pattern: string, path: string, base?: string): boolean {
	const file = slashes(path);
	if (base) {
		const root = slashes(base).replace(/\/$/, '');
		if (!file.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return false;
		return globToRegExp(slashes(pattern)).test(file.slice(root.length + 1));
	}
	const re = globToRegExp(slashes(pattern));
	if (re.test(file)) return true;
	if (!pattern.includes('/')) return re.test(file.slice(file.lastIndexOf('/') + 1));
	// "src/**/*.ts" against an absolute path: try every tail.
	let at = file.indexOf('/');
	while (at >= 0) {
		if (re.test(file.slice(at + 1))) return true;
		at = file.indexOf('/', at + 1);
	}
	return false;
}

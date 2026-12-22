/** The scripts a project offers, read from the files that define them. */

export interface Script {
	name: string;
	/** What it runs, to read before running it. */
	detail?: string;
	/** The command typed in the terminal. */
	command: string;
}
export type Runner = 'npm' | 'pnpm' | 'yarn' | 'bun' | 'deno';

/** Files that hold scripts. */
export const SCRIPT_FILES = ['package.json', 'deno.json', 'deno.jsonc', 'composer.json', 'Cargo.toml', 'Makefile', 'makefile', 'GNUmakefile', 'justfile', 'Justfile'];

/** One argument for PowerShell, bash and others alike, or undefined for a name none of them agree on. */
export function argument(text: string): string | undefined {
	if (/^[\w@:.\/][\w@:.\/+-]*$/.test(text)) return text;
	// PowerShell also takes curly quotes for quotes.
	return /^[^'"`$\\!\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u2018-\u201f]+$/u.test(text) && !text.startsWith('-') ? `'${text}'` : undefined;
}

/** The package manager: what package.json says, else the lock file next to it. */
export function runnerOf(packageManager: unknown, files: readonly string[]): Runner {
	const named = typeof packageManager === 'string' ? /^(npm|pnpm|yarn|bun)@/.exec(packageManager)?.[1] : undefined;
	if (named) return named as Runner;
	const has = (...names: string[]) => names.some((n) => files.includes(n));
	return has('bun.lock', 'bun.lockb') ? 'bun' : has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm';
}

const list = (scripts: unknown, run: string): Script[] =>
	!scripts || typeof scripts !== 'object'
		? []
		: Object.entries(scripts).flatMap(([name, value]) => {
				const arg = argument(name);
				const detail = typeof value === 'string' ? value : Array.isArray(value) ? value.join(' && ') : ((value as { command?: unknown })?.command as string | undefined);
				return arg ? [{ name, command: `${run} ${arg}`, ...(typeof detail === 'string' ? { detail } : {}) }] : [];
			});

/** `files`: names of the files in the same folder (and those above it, for lock files). */
export function parseScripts(file: string, text: string, files: readonly string[] = []): Script[] {
	if (/^(package|composer|deno)\.jsonc?$/.test(file)) {
		const data = JSON.parse(file.startsWith('deno') ? text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s?: string) => s ?? '').replace(/,(?=\s*[}\]])/g, '') : text) as { scripts?: unknown; tasks?: unknown; packageManager?: unknown };
		if (file.startsWith('deno')) return list(data.tasks, 'deno task');
		return list(data.scripts, file === 'composer.json' ? 'composer run-script' : `${runnerOf(data.packageManager, files)} run`);
	}
	if (file === 'Cargo.toml') {
		const app = /^\[\[bin\]\]/m.test(text) || files.includes('main.rs') || /^default-run\s*=/m.test(text);
		return ['build', ...(app ? ['run'] : []), 'test', 'check', 'clippy'].map((name) => ({ name, command: `cargo ${name}` }));
	}
	if (/justfile$/i.test(file)) {
		// Recipes that need arguments cannot run with one press.
		const recipes = [...text.matchAll(/^(@?)([A-Za-z_][\w-]*)((?:\s+[^:\n]+)?)\s*:(?!=)(.*)$/gm)].filter((m) => m[3]!.trim().split(/\s+/).every((p) => !p || p.includes('=')) && !m[2]!.startsWith('_')).map((m) => m[2]!);
		return [...new Set(recipes)].map((name) => ({ name, command: `just ${name}` }));
	}
	const targets = [...text.matchAll(/^([A-Za-z0-9][\w./-]*)\s*:(?![:=])([^\n]*)/gm)].map((m) => m[1]!);
	return [...new Set(targets)].filter((t) => !t.includes('%')).map((name) => ({ name, command: `make ${name}` }));
}

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';

/** Every file and package that loads before the window shows: static imports, from the app's first component. */
function loadedAtStart(entry: string) {
	const files = new Set<string>();
	const packages = new Map<string, string>();
	const todo = [resolve(entry)];
	while (todo.length) {
		const file = todo.pop()!;
		if (files.has(file)) continue;
		files.add(file);
		if (!/\.(ts|svelte)$/.test(file)) continue;
		const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
		for (const match of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:([^'";]*?)\s+from\s+)?['"]([^'"]+)['"]/gm)) {
			const [, names, from] = match as unknown as [string, string | undefined, string];
			// Only types in the braces: gone after compiling.
			if (names && /^\{[^}]*\}$/.test(names) && names.slice(1, -1).split(',').every((n) => !n.trim() || n.trim().startsWith('type '))) continue;
			const base = from.startsWith('#lib/') ? join('src/lib', from.slice(5)) : from.startsWith('.') ? join(dirname(file), from) : undefined;
			if (from.includes('?')) continue;
			if (!base) {
				if (!packages.has(from)) packages.set(from, file);
				continue;
			}
			const found = [base, `${base}.ts`, `${base}.svelte`, join(base, 'index.ts')].find((f) => existsSync(f) && /\.\w+$/.test(f));
			if (!found) throw new Error(`"${from}" in ${file} not found`);
			todo.push(resolve(found));
		}
	}
	return { files: [...files].map((f) => f.replaceAll('\\', '/')), packages };
}

it('loads no heavy code before the window shows', () => {
	const { files, packages } = loadedAtStart('src/lib/app/AppHost.svelte');
	// The walk works: it gets to the modules.
	expect(files.some((f) => f.endsWith('modules/explorer/index.ts'))).toBe(true);
	const heavy = [...packages].filter(([name]) => /^(@codemirror|@lezer|codemirror|three|pdfjs|@huggingface|onnxruntime|mermaid|tesseract|@xterm|sql\.js|dompurify|marked)\b/.test(name));
	expect(heavy).toEqual([]);
	expect(files.filter((f) => /material-icons\.ts|material-manifest|datapacks\/ids/.test(f))).toEqual([]);
	// Modules that are off by default bring only their description.
	const optIn = files.filter((f) => f.endsWith('/about.ts')).map((f) => f.replace('about.ts', 'index.ts'));
	expect(optIn.length).toBeGreaterThan(10);
	expect(files.filter((f) => optIn.includes(f))).toEqual([]);
});

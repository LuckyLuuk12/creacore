/**
 * Lists the texts of CreaCore that a language lacks, and those it no longer
 * needs: `bun run i18n`. With `--missing nl` it prints the missing ones as
 * JSON, ready to fill in and add to src/lib/i18n/locales/nl.json.
 */
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MANIFEST, parseManifest, readBundle } from '../src/lib/modules/templates/template.ts';
import { transform, wanted } from './i18n/transform.ts';

/** Every text, with the files it is in. */
export function collect(): Map<string, string[]> {
	const all = new Map<string, string[]>();
	for (const file of globSync('src/{lib,routes}/**/*.{ts,svelte}').sort()) {
		const id = resolve(file);
		if (!wanted(id)) continue;
		for (const text of transform(readFileSync(file, 'utf8'), id)?.texts ?? []) {
			const files = all.get(text) ?? [];
			if (!files.includes(file)) all.set(text, [...files, file]);
		}
	}
	// The forms of the templates that come with CreaCore.
	for (const file of globSync('src/lib/modules/templates/builtin/*.txt').sort()) {
		const manifest = parseManifest(readBundle(readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).get(MANIFEST)!);
		const said = [manifest.name, manifest.description, manifest.category, ...manifest.fields.flatMap((f) => [f.label, f.help, f.message])];
		for (const text of said) if (text && /\p{L}{2}/u.test(text) && !all.has(text)) all.set(text, [file]);
	}
	return all;
}

if (import.meta.main) {
	const all = collect();
	const at = process.argv.indexOf('--missing');
	for (const file of globSync('src/lib/i18n/locales/*.json').sort()) {
		const language = file.replace(/^.*[\\/]|\.json$/g, '');
		const texts = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
		const missing = [...all.keys()].filter((t) => !(t in texts));
		if (at > 0) {
			if (process.argv[at + 1] === language) console.log(JSON.stringify(Object.fromEntries(missing.map((t) => [t, ''])), null, '\t'));
			continue;
		}
		const unused = Object.keys(texts).filter((t) => !all.has(t));
		const same = Object.entries(texts).filter(([english, own]) => english === own).length;
		console.log(`${language}: ${all.size - missing.length} of ${all.size} texts, ${missing.length} missing, ${unused.length} no longer used, ${same} the same as in English`);
	}
}

/**
 * Takes the outlines of a few Lucide icons (ISC) as plain SVG, for the icon
 * collections that are drawn from them and for icons outside the webview.
 *
 * Run with `bun scripts/generate-file-glyphs.ts` after updating the package.
 * Output: src/lib/core/icons/glyphs.json
 */
import { readFileSync, writeFileSync } from 'node:fs';

const ICONS: Record<string, string> = {
	code: 'code',
	web: 'globe',
	style: 'brush',
	image: 'image',
	data: 'braces',
	audio: 'eighth-notes',
	video: 'film',
	archive: 'archive',
	table: 'table',
	terminal: 'square-terminal',
	font: 'type',
	text: 'text-align-start',
	settings: 'settings-2',
	model: 'box',
	lock: 'lock',
	book: 'book-open',
	diagram: 'workflow',
	mail: 'mail',
	calendar: 'calendar',
	database: 'database',
	game: 'pickaxe',
	notebook: 'notebook-text',
	slides: 'presentation',
	program: 'app-window',
	/** Outlines of whole pages and folders. */
	'@file': 'file',
	'@folder': 'folder',
	'@folder-open': 'folder-open'
};

const out: Record<string, string> = {};
for (const [kind, name] of Object.entries(ICONS)) {
	const text = readFileSync(`node_modules/@lucide/svelte/dist/icons/${name}.svelte`, 'utf8');
	const line = text.split('\n').find((l) => l.includes('export const __iconData = '));
	if (!line) throw new Error(`No outline in ${name}`);
	const data = JSON.parse(line.slice(line.indexOf('{'), line.lastIndexOf('}') + 1)) as { node: [string, Record<string, string>][] };
	out[kind] = data.node.map(([tag, attributes]) => `<${tag} ${Object.entries(attributes).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('');
}
writeFileSync('src/lib/core/icons/glyphs.json', `${JSON.stringify(out, null, '\t')}\n`);
console.log(`${Object.keys(out).length} glyphs`);

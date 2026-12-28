import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUTTON_TOPICS, topicOfButton } from './topic-of-button';
import { TOPICS } from './topics';

const read = (pattern: string) => globSync(pattern).map((path) => ({ path: path.replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }));
const sources = read('src/lib/**/*.{ts,svelte}').filter((f) => !f.path.includes('/site/') && !f.path.endsWith('.test.ts'));

describe('tutorial', () => {
	it('has a topic for every plugin', () => {
		const covered = new Set(TOPICS.flatMap((t) => t.modules));
		const ids = read('src/lib/modules/*/{about,index}.ts').flatMap((f) => {
			const start = f.text.search(/: ModuleDefinition(?: =|\b)/);
			const own = start < 0 ? undefined : /^\s+id(?:: '([^']+)')?,/m.exec(f.text.slice(start));
			return own ? [own[1] ?? /const id = '([^']+)'/.exec(f.text)?.[1] ?? `? ${f.path}`] : [];
		});
		expect(ids.length).toBeGreaterThan(45);
		expect(ids.filter((id) => !covered.has(id))).toEqual([]);
		expect([...covered].filter((id) => !ids.includes(id))).toEqual([]);
	});

	it('has a topic for every button that can be hidden', () => {
		const ids = sources.flatMap((f) => [...f.text.matchAll(/<Hideable(?:Group)? (?:id|group)="([^"]+)"/g)].map((m) => m[1]!));
		expect(ids.length).toBeGreaterThan(80);
		expect(ids.filter((id) => !topicOfButton(id))).toEqual([]);
	});

	it('finds the longest match', () => {
		expect(topicOfButton('workbench.themeEditor')).toBe('theme');
		expect(topicOfButton('explorer.newFile')).toBe('explorer');
		expect(topicOfButton('menu.file')).toBe('palette');
		expect(topicOfButton('unknown.button')).toBeUndefined();
	});

	it('names topics, commands and previews that exist', () => {
		const ids = TOPICS.map((t) => t.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(Object.values(BUTTON_TOPICS).filter((t) => !ids.includes(t))).toEqual([]);
		const commands = TOPICS.flatMap((t) => (t.action ? [t.action.command] : []));
		expect(commands.filter((c) => !sources.some((f) => f.text.includes(`'${c}'`)))).toEqual([]);
		const drawn = readFileSync('src/lib/site/previews/Preview.svelte', 'utf8');
		const previews = [...drawn.matchAll(/^\t\t\[\w+, '([^']+)'\]/gm)].flatMap((m) => m[1]!.split(' '));
		expect([...previews].sort()).toEqual([...ids].sort());
		const files = read('src/lib/site/previews/*.svelte').map((f) => f.text).join('\n');
		expect(ids.filter((id) => !files.includes(`{#if id === '${id}'}`) && !files.includes(`{:else if id === '${id}'}`))).toEqual([]);
	});
});

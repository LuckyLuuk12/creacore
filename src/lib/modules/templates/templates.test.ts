import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { inOneLine, projectFolder } from './create';
import { parseRepository } from './repository';
import { buildFolders, isPrivate, nameSwap } from './save';
import { commandsFor, compareVersions, fill, FILTERS, folderName, globMatches, holds, MANIFEST, parseManifest, planFiles, problem, readBundle, render, resolveValues, safePath, withDefaults, type Values } from './template';
import { mavenVersions, neoForgeGame } from './versions';

describe('places', () => {
	const values = { name: 'My Cool-App 2', package: 'com.example.app', kotlin: 'true', java: 'false', minecraft: '1.21.10', quote: 'a "b" \\ c' };

	it('fills in names with filters and leaves what is not ours', () => {
		expect(fill('{{name}} {{ name.kebab }} {{name.snake}} {{name.pascal}} {{name.camel}} {{name.flat}}', values)).toBe('My Cool-App 2 my-cool-app-2 my_cool_app_2 MyCoolApp2 myCoolApp2 mycoolapp2');
		expect(fill('{{package.path}}/x "{{quote.json}}"', values)).toBe('com/example/app/x "a \\"b\\" \\\\ c"');
		expect(fill('${{ github.token }} {{other}} style={{ flex: 1 }}', values)).toBe('${{ github.token }} {{other}} style={{ flex: 1 }}');
		expect(() => fill('{{name.nope}}', values)).toThrow('nope');
		// Filled in text is not looked at again.
		expect(fill('{{a}}', { a: '{{b}}', b: 'x' })).toBe('{{b}}');
	});

	it('always gives a usable name', () => {
		expect([FILTERS.kebab!('日本'), FILTERS.pascal!('é b'), FILTERS.kebab!("Luuk's HTTPServer")]).toEqual(['project', 'EB', 'luuks-httpserver']);
		expect([folderName('a/b: c?'), folderName('..'), folderName('con'), folderName('x. ')]).toEqual(['a b c', '', 'con-project', 'x']);
	});

	it('understands conditions', () => {
		const yes = ['kotlin', '!java', 'minecraft >= 1.21.9', 'minecraft < 26.1', 'java || kotlin', "package == 'com.example.app'", 'java && java || kotlin'];
		expect(yes.filter((c) => !holds(c, values))).toEqual([]);
		expect(['java', 'minecraft >= 1.21.11', 'kotlin && java'].filter((c) => holds(c, values))).toEqual([]);
		expect(() => holds('nope', values)).toThrow('no field');
		expect(() => holds('kotlin ~ 3', values)).toThrow('not a condition');
		expect(compareVersions('26.1', '1.21.11')).toBeGreaterThan(0);
	});

	it('shows and hides blocks, with the lines of the tags', () => {
		expect(render('a\n{{#if java}}\nb\n{{else}}\nc {{name}}\n{{/if}}\nd\n', values)).toBe('a\nc My Cool-App 2\nd\n');
		expect(render('x{{#if kotlin}}y{{/if}}z', values)).toBe('xyz');
		expect(render('{{#if java}}\n{{#if kotlin}}\na\n{{else}}\nb\n{{/if}}\n{{/if}}\nend', values)).toBe('end');
		expect(render('{{#if kotlin}}\r\na\r\n{{/if}}\r\nb', values)).toBe('a\r\nb');
		expect(() => render('{{#if kotlin}}a', values)).toThrow('not closed');
		expect(() => render('a{{/if}}', values)).toThrow('too many');
	});
});

describe('files', () => {
	it('never leaves the project', () => {
		for (const path of ['../x', 'a/../../b', '/etc/x', 'C:/x', 'a\\b', 'a//b', '.git/hooks/pre-commit', 'sub/.GIT/config', 'git~1/x', 'nul.txt', 'a/b.', 'a:b', '']) expect(() => safePath(path), path).toThrow();
		expect(safePath('.github/workflows/build.yml')).toBe('.github/workflows/build.yml');
		const m = parseManifest('{"name":"x"}');
		expect(() => planFiles(m, ['{{name}}'], { name: '../../evil' })).toThrow();
		expect(() => planFiles(m, ['{{name}}', 'a'], { name: 'A' })).toThrow('both');
	});

	it('knows globs', () => {
		expect([globMatches('src/', 'src/a/b.ts'), globMatches('**/*.png', 'a.png'), globMatches('**/*.png', 'x/y/a.png'), globMatches('*.png', 'x/a.png'), globMatches('a.c', 'abc'), globMatches('**', 'x/y')]).toEqual([true, true, true, false, false, true]);
	});

	it('leaves out what is private or built', () => {
		expect(['.env', 'a/.env.local', '.npmrc', 'x/key.pem', 'debug.keystore'].every(isPrivate)).toBe(true);
		expect(['.env.example', 'env.ts', 'keys.md'].some(isPrivate)).toBe(false);
		expect(buildFolders(['src-tauri/Cargo.toml', 'package.json'])).toEqual(['target', 'dist', '.expo']);
	});
});

it('swaps a name in every way of writing', () => {
	const { swap, folder } = nameSwap('my-app');
	expect(swap('name = "my-app"; use my_app::x; class MyAppClient; my-apple; "my_app_lib"')).toBe('name = "{{name.kebab}}"; use {{name.snake}}::x; class {{name.pascal}}Client; my-apple; "{{name.snake}}_lib"');
	expect(folder).toBe('{{name.kebab}}');
	expect(nameSwap('My App').swap('My App, my-app, MyApp')).toBe('{{name}}, {{name.kebab}}, {{name.pascal}}');
	expect(nameSwap('a+b').swap('a+b aab')).toBe('{{name}} aab');
});

describe('manifest', () => {
	it('says what is wrong', () => {
		const wrong = (m: unknown) => () => parseManifest(typeof m === 'string' ? m : JSON.stringify(m));
		expect(wrong('{')).toThrow('not valid JSON');
		expect(wrong({})).toThrow('"name" is missing');
		expect(wrong({ name: 'a', fields: [{ id: 'a b' }] })).toThrow('letters and digits');
		expect(wrong({ name: 'a', fields: [{ id: 'a', type: 'choice' }] })).toThrow('needs "options"');
		expect(wrong({ name: 'a', fields: [{ id: 'a', pattern: '(' }] })).toThrow('regular expression');
		expect(wrong({ name: 'a', commands: [{}] })).toThrow('needs a "run"');
	});

	it('lets fields follow the ones above until they are changed', () => {
		const n = parseManifest(JSON.stringify({ name: 't', fields: [{ id: 'name', default: 'x' }, { id: 'id', default: '{{name.kebab}}' }] }));
		expect(withDefaults(n, { name: 'A B' })).toEqual({ name: 'A B', id: 'a-b' });
		expect(withDefaults(n, { name: 'A B', id: 'z' }).id).toBe('z');
	});

	it('refuses commands with hidden characters', () => {
		const m = parseManifest(JSON.stringify({ name: 't', commands: ['echo {{name}}'] }));
		expect(() => commandsFor(m, { name: 'a\nrm x' }, true)).toThrow();
	});
});

it('reads addresses of repositories', () => {
	expect(parseRepository('sveltejs/kit#main')).toEqual({ url: 'https://github.com/sveltejs/kit', branch: 'main', name: 'kit', github: 'sveltejs/kit' });
	expect(parseRepository('https://github.com/a/b.git')).toMatchObject({ url: 'https://github.com/a/b.git', name: 'b', github: 'a/b' });
	expect(parseRepository('https://github.com/a/b/tree/dev')).toMatchObject({ url: 'https://github.com/a/b', branch: 'dev' });
	expect(parseRepository('git@gitlab.com:group/sub/c.git')).toMatchObject({ name: 'c', github: undefined });
	for (const bad of ['', 'word', 'ext::sh -c x', '--upload-pack=x/y', 'file:///c/x', 'C:\\x\\y', 'a/b#--x', 'http://x/y']) expect(parseRepository(bad), bad).toBeUndefined();
});

it('reads versions', () => {
	expect(mavenVersions('<version>1.9</version><version>1.10</version><version><b></version>')).toEqual(['1.10', '1.9']);
	expect(['21.1.268', '21.0.167', '26.3.0.119', '26.1.2.130'].map(neoForgeGame)).toEqual(['1.21.1', '1.21', '26.3', '26.1.2']);
});

it('puts commands in one line that stops at a mistake', () => {
	expect(inOneLine(['a', 'b', 'c'], 'C:\\Windows\\powershell.exe')).toBe('a; if ($?) { b; if ($?) { c } }');
	expect(inOneLine(['a', 'b'], 'pwsh.exe')).toBe('a && b');
});

describe('templates of CreaCore', () => {
	const folder = 'src/lib/modules/templates/builtin';
	/** Every combination of the choices. */
	const forms = (m: ReturnType<typeof parseManifest>): Values[] =>
		m.fields.reduce<Values[]>(
			(all, f) => {
				const options = f.type === 'boolean' ? ['true', 'false'] : f.type === 'text' ? (f.required ? [undefined] : ['', 'He said "hi" \\ $x']) : f.options.map((o) => o.value);
				return all.flatMap((v) => options.map((o) => (o === undefined ? v : { ...v, [f.id]: o })));
			},
			[{ name: m.fields.find((f) => f.id === 'name')!.pattern?.test('Tom\'s "New" App') ? 'Tom\'s "New" App' : 'my-tool' }]
		);

	for (const file of readdirSync(folder)) {
		it(`${file} works with every choice`, async () => {
			const files = readBundle(readFileSync(`${folder}/${file}`, 'utf8'));
			const m = parseManifest(files.get(MANIFEST)!);
			for (const typed of forms(m)) {
				const form = withDefaults(m, typed);
				expect(m.fields.filter((f) => problem(f, form[f.id]!)).map((f) => f.id), JSON.stringify(form)).toEqual([]);
				const values = await resolveValues(m, form, async () => undefined);
				for (const [id, v] of Object.entries(values)) if (id in m.values) expect(v, id).not.toBe('');
				const made = new Map(planFiles(m, [...files.keys()], values).map((f) => [f.path, render(files.get(f.from)!, values)]));
				for (const [path, text] of made) {
					expect(text, path).not.toMatch(/\{\{\s*(#|\/|else|[a-z]+(\.[a-z]+)*\s*\}\})/i);
					expect(text, path).not.toContain('\u2014');
					if (/\.(json|mcmeta)$/.test(path)) expect(() => JSON.parse(text), `${path}\n${text}`).not.toThrow();
				}
				commandsFor(m, values, true);
				expect(projectFolder(m, form, '/x')).toBeTruthy();
				if (m.open && !m.include.includes('creacore-plugin')) expect([...made.keys()]).toContain(render(m.open, values));
			}
		});
	}
});

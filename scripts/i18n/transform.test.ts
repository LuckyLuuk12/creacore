import { describe, expect, it } from 'vitest';
import { transform, wanted } from './transform.ts';

const file = (name: string) => `/x/src/lib/modules/some/${name}`;
const ts = (code: string, name = 'code.ts') => transform(code, file(name));
const svelte = (code: string) => transform(code, file('View.svelte'));

describe('texts in code', () => {
	it('are found by the property they are in, or by looking like a sentence', () => {
		expect(ts(`const a = { title: 'Open', other: 'thing' };`)?.texts).toEqual(['Open']);
		expect(ts(`throw new Error('No such file here');`)?.texts).toEqual(['No such file here']);
		expect(ts('notifications.info(`${n} files copied`);')?.code).toContain('__t("{0} files copied", n)');
		expect(ts(`const s = { title: ok ? 'Yes it is' : 'No' };`)?.texts).toEqual(['Yes it is', 'No']);
	});
	it('are left alone where they are values', () => {
		expect(ts(`const s = { key: 'a.b', keybinding: 'Delete', type: 'Folder', default: 'Daily' };`)).toBeUndefined();
		expect(ts(`if (e.message === 'Not found here' || s.includes('Not found')) go();`)).toBeUndefined();
		expect(ts(`log.info('Started the thing');`)).toBeUndefined();
		expect(ts(`throw new Error('Save cancelled');`)).toBeUndefined();
		expect(ts(`import x from 'Some thing'; type T = 'One thing';`)).toBeUndefined();
	});
	it('stay on their line', () => {
		const code = 'const a = {\n\ttitle: `One ${x} two\nthree`,\n};\nconst last = 1;';
		const out = ts(code)!.code;
		expect(out.split('\n').indexOf('const last = 1;')).toBe(code.split('\n').indexOf('const last = 1;'));
	});
});

describe('texts in components', () => {
	it('join text and values, and keep the spaces around them', () => {
		const out = svelte('<script>let n = 1;</script>\n<p>{n} files <b>selected</b> now</p>')!;
		expect(out.texts).toEqual(['{0} files', 'selected', 'now']);
		expect(out.code).toContain('{__t("{0} files", n)} <b>{__t("selected")}</b> {__t("now")}');
	});
	it('are found in attributes, not in code and keys', () => {
		const out = svelte('<button title="Close {name}" class="Big Thing">x</button><kbd>Shift</kbd><code>Some code</code>')!;
		expect(out.texts).toEqual(['Close {0}']);
		expect(out.code).toMatch(/^<script module>import/);
	});
});

it('leaves out tests, workers and legal pages', () => {
	expect(wanted(file('a.ts'))).toBe(true);
	expect(wanted(file('a.test.ts'))).toBe(false);
	expect(wanted(file('a.worker.ts'))).toBe(false);
	expect(wanted('/x/src/routes/site/terms/+page.svelte')).toBe(false);
});

it('takes texts said by hand, and what went wrong', () => {
	expect(ts("const s = t(`${n} items`) + t('less than that', n);")!.code).toContain('t(__t("{0} items", n))');
	expect(ts("const s = t(`${n} items`) + t('less than that');")!.texts).toEqual(['{0} items', 'less than that']);
	expect(ts('app.reportError(error, `"${name}" failed`); fail(\'notFound\', `${path} is gone`);')!.texts).toEqual(['"{0}" failed', '{0} is gone']);
});

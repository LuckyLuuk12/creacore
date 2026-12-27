import { describe, expect, it } from 'vitest';
import { CustomEditorModel, customEditorsOf, fitsSelector } from './custom-editor.svelte';

describe('editors from extensions', () => {
	it('reads them from a manifest, and leaves out what makes no sense', () => {
		const manifest = { contributes: { customEditors: [{ viewType: 'a', displayName: 'A', selector: [{ filenamePattern: '*.a' }, {}], priority: 'option' }, { selector: [] }, null, { viewType: 'b' }] } };
		expect(customEditorsOf(manifest as never)).toEqual([
			{ viewType: 'a', displayName: 'A', selector: ['*.a'], priority: 'option' },
			{ viewType: 'b', displayName: undefined, selector: [], priority: 'default' }
		]);
		expect(customEditorsOf({} as never)).toEqual([]);
	});

	it('finds the files of an editor by its patterns', () => {
		expect(fitsSelector(['*.{diff,patch}'], 'C:\\work\\a.PATCH')).toBe(true);
		expect(fitsSelector(['*.pdf'], '/work/pdf.txt')).toBe(false);
		// As the Java extension writes them.
		const java = ['vscode-remote:/**/*.class', 'file:/**/*.class'];
		expect(fitsSelector(java, 'C:\\work\\out\\A.class')).toBe(true);
		expect(fitsSelector(java, '/work/A.class')).toBe(true);
		expect(fitsSelector([java[0]!], '/work/A.class')).toBe(false);
	});

	it('goes back and forth in the text', () => {
		const model = new CustomEditorModel('a', 'one');
		model.kind = 'text';
		model.remember();
		model.text = 'two';
		expect(model.step(true)).toBe(true);
		expect(model.text).toBe('one');
		expect(model.step(true)).toBe(false);
		expect(model.step(false)).toBe(true);
		expect(model.text).toBe('two');
	});

	it('lets only the extension say whether its own document is saved', () => {
		const model = new CustomEditorModel('a');
		model.kind = 'custom';
		model.saved.mark('');
		expect(model.saved.matches('')).toBe(false);
		model.edited = true;
		expect(model.dirty).toBe(true);
	});
});

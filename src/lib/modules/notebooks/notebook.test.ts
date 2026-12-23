import { describe, expect, it } from 'vitest';
import { ansiRuns, overwritten, plainText } from '#lib/modules/text-files/ansi.ts';
import { bestOf, joined, lined, newCell, readNotebook, toScript, writeNotebook } from './notebook';

const TEXT = `{
 "cells": [
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": [
    "# Title\\n",
    "text"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": 2,
   "metadata": {
    "own": true
   },
   "outputs": [],
   "source": [
    "!ls\\n",
    "x = 'é'"
   ]
  }
 ],
 "metadata": {
  "other": 1
 },
 "nbformat": 4,
 "nbformat_minor": 2
}
`;

describe('notebooks', () => {
	it('are written as they were', () => {
		const { notebook, layout } = readNotebook(TEXT);
		expect(writeNotebook(notebook, layout)).toBe(TEXT);
	});
	it('split and join lines', () => {
		for (const text of ['', 'a', 'a\n', 'a\n\nb']) expect(joined(lined(text))).toBe(text);
		expect(lined('a\nb')).toEqual(['a\n', 'b']);
	});
	it('refuse what is not one', () => {
		expect(() => readNotebook('[]')).toThrow();
		expect(() => readNotebook('{"nbformat":3,"worksheets":[]}')).toThrow(/old version/);
		expect(readNotebook('').notebook.cells).toHaveLength(1);
	});
	it('become a script', () => {
		expect(toScript(readNotebook(TEXT).notebook)).toBe("# %% [markdown]\n# # Title\n# text\n\n# %%\n# !ls\nx = 'é'\n");
	});
	it('choose what to show', () => {
		expect(bestOf({ 'text/plain': 'x', 'text/html': '<table></table>' })).toBe('text/html');
		expect(bestOf({ 'text/plain': 'x', 'text/html': '<div><script>go()</script></div>' })).toBe('text/plain');
		expect(bestOf({ 'text/plain': 'x', 'image/png': 'AA' })).toBe('image/png');
		expect(newCell('markdown').outputs).toBeUndefined();
	});
});

describe('terminal text', () => {
	it('is coloured', () => {
		expect(ansiRuns('a\x1b[31mb\x1b[0mc')).toEqual([
			{ text: 'a', style: '' },
			{ text: 'b', style: 'color:#e0565b' },
			{ text: 'c', style: '' }
		]);
		expect(ansiRuns('\x1b[38;2;1;2;3;1mx')[0]!.style).toBe('color:rgb(1,2,3);font-weight:600');
	});
	it('is written over', () => {
		expect(overwritten('10%\r20%\r100%\nok')).toBe('100%\nok');
		expect(overwritten('abc\rx')).toBe('xbc');
		expect(overwritten('a\r\nb')).toBe('a\nb');
		expect(plainText('\x1b[1;32mok\x1b[0m \x1b]0;t\x07x')).toBe('ok x');
	});
});

describe('names for suggestions', () => {
	it('finds what a cell names', async () => {
		const { namesIn } = await import('./suggest');
		const found = namesIn('import numpy as np, os.path\nfrom math import sqrt as root, pi\ntotal: int = 3\na, b = 1, 2\nif a == b: pass\nasync def go(x):\n\tpass\nclass Car: ...\nfor row in rows:\n\tpass\nwith open("f") as file:\n\tpass');
		expect([...found.keys()].sort()).toEqual(['Car', 'a', 'b', 'file', 'go', 'np', 'os', 'pi', 'root', 'row', 'total'].sort());
		expect(found.get('go')).toBe('function');
	});
});

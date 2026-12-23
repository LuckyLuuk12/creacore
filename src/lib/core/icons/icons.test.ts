import { describe, expect, it } from 'vitest';
import { chosenType, isTypeKey, parseIconRef, typeKey } from './collections.ts';
import { DRAWN, drawnId, drawnSvg } from './drawn-icons.ts';
import { iconFileName, graySvg } from './icon-svg.ts';
import { FILE_KINDS } from './kinds.ts';
import glyphs from './glyphs.json';

describe('file icons', () => {
	it('finds the icon set by hand: whole name, then the longest extension', () => {
		const chosen = { ts: 'a', 'test.ts': 'b', dockerfile: 'c' };
		expect(chosenType('x.ts', chosen)).toBe('ts');
		expect(chosenType('C:\\p\\x.TEST.ts', chosen)).toBe('test.ts');
		expect(chosenType('Dockerfile', chosen)).toBe('dockerfile');
		expect(chosenType('constructor', chosen)).toBeUndefined();
		expect(typeKey(' *.MP4 ')).toBe('mp4');
		expect(isTypeKey('a/b')).toBe(false);
	});

	it('reads only icons of collections it knows', () => {
		expect(parseIconRef('tiles:video-MP4')).toEqual({ from: 'tiles', id: 'video-MP4' });
		expect(parseIconRef('own:12ab')).toEqual({ from: 'own', id: '12ab' });
		for (const bad of ['', 'tiles', 'other:x', 'own:../x', 'tiles:"/><script>']) expect(parseIconRef(bad)).toBeUndefined();
		expect(iconFileName('material:c++')).toBe('material_c__');
	});

	it('draws every kind in every collection', () => {
		for (const kind of FILE_KINDS) if (kind !== 'file') expect(Object.keys(glyphs)).toContain(kind);
		for (const collection of DRAWN) {
			for (const id of [...FILE_KINDS, 'folder', 'folder-open', 'code-ABCD', 'nothing-<x>', drawnId({ name: 'a.7z' })]) {
				const svg = drawnSvg(collection, id);
				expect(svg).toMatch(/^<svg [^>]+>.+<\/svg>$/);
				expect(svg).not.toMatch(/undefined|NaN|<x>/);
			}
		}
		expect(drawnId({ name: 'clip.webm' })).toBe('video-WEBM');
	});

	it('takes the color out of a drawing', () => {
		expect(graySvg('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>')).toContain('<g filter="url(#cc-gray)"><path d="M0 0"/></g></svg>');
	});
});

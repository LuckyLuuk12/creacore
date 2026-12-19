import { describe, expect, it } from 'vitest';
import { splitChangelog } from './release-notes.ts';

describe('the full changelog line', () => {
	it('comes out of the body as a link', () => {
		expect(splitChangelog('### Fixes\n\n- x\n\n**Full Changelog**: https://github.com/o/r/compare/v1...v2\n')).toEqual({
			body: '### Fixes\n\n- x',
			changelog: 'https://github.com/o/r/compare/v1...v2'
		});
		expect(splitChangelog('Just text')).toEqual({ body: 'Just text', changelog: undefined });
	});
});

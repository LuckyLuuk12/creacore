import { describe, expect, it } from 'vitest';
import { parseLog, releaseNotes } from './notes.ts';

const log = [
	['a'.repeat(40), 'feat: improve video editor [minor]', 'Adds bands.\n\nCo-Authored-By: Someone <x@y.z>', 'Luuk'],
	['b'.repeat(40), 'fix(pdf): save *bold* text', '', 'Luuk'],
	['c'.repeat(40), 'Update README', '', 'Luuk']
]
	.map((c) => `${c.join('\x1f')}\x1e\n`)
	.join('');

describe('release notes', () => {
	it('groups the commits by type and links each one', () => {
		const notes = releaseNotes(parseLog(log), { repository: 'o/r', previous: 'v0.1.1', tag: 'v0.1.2' });
		expect(notes).toBe(
			[
				'### Features',
				'',
				`- improve video editor ([aaaaaaa](https://github.com/o/r/commit/${'a'.repeat(40)}))`,
				'  Adds bands.',
				'',
				'### Fixes',
				'',
				`- **pdf:** save \\*bold\\* text ([bbbbbbb](https://github.com/o/r/commit/${'b'.repeat(40)}))`,
				'',
				'### Other Changes',
				'',
				`- Update README ([ccccccc](https://github.com/o/r/commit/${'c'.repeat(40)}))`,
				'',
				'**Full Changelog**: https://github.com/o/r/compare/v0.1.1...v0.1.2',
				''
			].join('\n')
		);
	});

	it('leaves out the markers for the release', () => {
		const markers = ['[skip ci]', '[ci skip]', '[no ci]', '[skip-ci]', '[skip release]', '[skip-release]', '[MINOR]'];
		const commits = markers.map((m) => ({ hash: 'd'.repeat(40), subject: `ci: sponsor button ${m}`, body: '', author: 'Luuk' }));
		const lines = releaseNotes(commits, { repository: 'o/r', tag: 'v1' }).split('\n').filter((l) => l.startsWith('- '));
		expect(new Set(lines)).toEqual(new Set([`- sponsor button ([ddddddd](https://github.com/o/r/commit/${'d'.repeat(40)}))`]));
	});

	it('links all commits of a first release', () => {
		expect(releaseNotes([], { repository: 'o/r', tag: 'v0.1.0' })).toBe('No changes since the previous release.\n\n**Full Changelog**: https://github.com/o/r/commits/v0.1.0\n');
	});
});

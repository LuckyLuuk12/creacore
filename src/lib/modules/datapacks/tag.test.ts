import { expect, it } from 'vitest';
import { readTag, sorted, writeTag } from './tag';

it('reads and writes tags', () => {
	const json = { values: ['stone', { id: '#a:b', required: false }, 3, { id: 'dirt', required: true }] };
	const values = readTag(json);
	expect(values).toEqual([{ id: 'stone', optional: false }, { id: '#a:b', optional: true }, { id: 'dirt', optional: false }]);
	expect(writeTag(json, values)).toEqual({ values: ['stone', { id: '#a:b', required: false }, 'dirt'] });
	expect(writeTag({ replace: true, other: 1 }, [])).toEqual({ replace: true, other: 1, values: [] });
	expect(writeTag({ replace: true }, [], false)).toEqual({ values: [] });
	expect(sorted(values).map((v) => v.id)).toEqual(['#a:b', 'dirt', 'stone']);
});

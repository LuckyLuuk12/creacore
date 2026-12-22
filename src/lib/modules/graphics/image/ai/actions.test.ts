import { expect, it } from 'vitest';
import { roughly } from './actions';

it('says roughly how long something takes', () => {
	expect(roughly(20_000)).toBe('less than a minute');
	expect(roughly(70_000)).toBe('about 1 minute');
	expect(roughly(2_640_000)).toBe('about 44 minutes');
});

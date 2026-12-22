import { describe, expect, it } from 'vitest';
import { addDays, addMonths, dayOrder, isDay, monthDays, readDay, readTime, showDay } from './dates';

describe('days', () => {
	const from = '2026-12-22'; // a Tuesday
	const read = (text: string, order: 'dmy' | 'mdy' | 'ymd' = 'dmy') => readDay(text, from, order, 'en');

	it('knows which days exist', () => {
		expect(isDay('2028-02-29')).toBe(true);
		expect(isDay('2026-02-29')).toBe(false);
		expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
		expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
		expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
	});
	it('reads dates as people type them', () => {
		expect(['31-12-2026', '31/12/2026', '31.12.26', '31122026', '2026-12-31', '20261231', '31 dec', 'Dec 31 2026', '31 december', '31/12'].map((t) => read(t))).toEqual(Array(10).fill('2026-12-31'));
		expect(read('12/31/2026', 'mdy')).toBe('2026-12-31');
		expect(read('12312026', 'mdy')).toBe('2026-12-31');
		expect(read('3/4', 'mdy')).toBe('2027-03-04');
		expect(read('3/4')).toBe('2027-04-03');
	});
	it('reads words and steps', () => {
		expect(read('tomorrow')).toBe('2026-12-23');
		expect(read('friday')).toBe('2026-12-25');
		expect(read('tuesday')).toBe('2026-12-29');
		expect(read('+3')).toBe('2026-12-25');
		expect(read('2w')).toBe('2027-01-05');
		expect(read('in 1 month')).toBe('2027-01-22');
	});
	it('refuses what is no day', () => {
		for (const t of ['', '32-1-2026', '29 feb 2026', 'soon', '12', '2026-13-01']) expect(read(t)).toBeUndefined();
	});
	it('fills a calendar', () => {
		const days = monthDays(2026, 12, 1);
		expect(days[0]).toBe('2026-11-30');
		expect(days).toHaveLength(42);
		expect(monthDays(2026, 12, 0)[0]).toBe('2026-11-29');
	});
	it('shows days', () => {
		expect(showDay('2026-12-22', from)).toBe('Today');
		expect(showDay('2027-01-05', from, 'en-GB')).toBe('5 Jan 2027');
		expect(dayOrder('en-US')).toBe('mdy');
		expect(dayOrder('nl-NL')).toBe('dmy');
	});
	it('reads times', () => {
		expect(['9', '9:05', '0930', '9.30 pm', '12am', '25', '9:75'].map(readTime)).toEqual(['09:00', '09:05', '09:30', '21:30', '00:00', undefined, undefined]);
	});
});

import { expect, it } from 'vitest';
import { dueGroup, setDue, setStatus } from './task-line';

it('changes only the status', () => {
	expect(setStatus('  - [ ] a [x] b', 'x')).toBe('  - [x] a [x] b');
	expect(setStatus('no task', 'x')).toBe('no task');
});
it('sets, changes and removes a date', () => {
	expect(setDue('- [ ] a', '2026-01-02')).toBe('- [ ] a 📅 2026-01-02');
	expect(setDue('- [ ] a 📅 2026-01-02 #b', '2026-03-04')).toBe('- [ ] a 📅 2026-03-04 #b');
	expect(setDue('- [ ] a [due:: 2026-01-02] c', undefined)).toBe('- [ ] a c');
	expect(setDue('- [ ] due:2026-01-02', '2026-01-03')).toBe('- [ ] due:2026-01-03');
});
it('groups by date', () => {
	expect(['2026-12-30', '2026-12-31', '2027-01-06', '2027-01-07', undefined].map((d) => dueGroup(d, '2026-12-31'))).toEqual(['Late', 'Today', 'This week', 'Later', 'No date']);
});

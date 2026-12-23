import { expect, it } from 'vitest';
import { duration, readCalendar } from './ics';

const make = (...events: string[]) => `BEGIN:VCALENDAR\r\nX-WR-CALNAME:Mine\r\nBEGIN:VTIMEZONE\r\nTZID:Own Zone\r\nBEGIN:STANDARD\r\nDTSTART:16010101T030000\r\nTZOFFSETTO:+0100\r\nRRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:16010101T020000\r\nTZOFFSETTO:+0200\r\nRRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n${events.map((e) => `BEGIN:VEVENT\r\n${e.replace(/\n/g, '\r\n')}\r\nEND:VEVENT\r\n`).join('')}END:VCALENDAR`;
const starts = (ics: string, from = '2026-01-01', to = '2027-01-01') =>
	readCalendar(ics)
		.between(new Date(from), new Date(to))
		.map((e) => e.start.toISOString().slice(0, 16));
const rule = (r: string, start = '20260105T090000Z', more = '') => starts(make(`UID:a\nDTSTART:${start}\nRRULE:${r}${more}`));

it('reads an event', () => {
	const c = readCalendar(make('UID:1\nSUMMARY:Lunch\\, big\nDTSTART;TZID=Europe/Amsterdam:20260701T120000\nDTEND;TZID=Europe/Amsterdam:20260701T133000\nLOCATION:Here\nDESCRIPTION:one\\n two\n  three\nATTENDEE;CN="A, B":mailto:a@b.c'));
	const [e] = c.between(new Date('2026-07-01'), new Date('2026-07-02'));
	expect([c.name, e!.title, e!.start.toISOString(), e!.end.toISOString(), e!.text, e!.people]).toEqual(['Mine', 'Lunch, big', '2026-07-01T10:00:00.000Z', '2026-07-01T11:30:00.000Z', 'one\n two three', ['A, B']]);
	expect(() => readCalendar('x')).toThrow();
	expect(duration('-P1DT2H')).toBe(-26 * 3_600_000);
});
it('repeats', () => {
	expect(rule('FREQ=DAILY;COUNT=3')).toEqual(['2026-01-05T09:00', '2026-01-06T09:00', '2026-01-07T09:00']);
	expect(rule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20260121T090000Z')).toEqual(['2026-01-05T09:00', '2026-01-07T09:00', '2026-01-19T09:00', '2026-01-21T09:00']);
	expect(rule('FREQ=MONTHLY;BYDAY=-1FR;COUNT=2')).toEqual(['2026-01-30T09:00', '2026-02-27T09:00']);
	expect(rule('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=2')).toEqual(['2026-01-30T09:00', '2026-02-27T09:00']);
	expect(rule('FREQ=MONTHLY;COUNT=3', '20260131T090000Z')).toEqual(['2026-01-31T09:00', '2026-03-31T09:00', '2026-05-31T09:00']);
	expect(rule('FREQ=YEARLY;COUNT=2', '20240229T090000Z')).toEqual([]);
	expect(rule('FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO')).toEqual(['2026-05-11T09:00']);
	expect(rule('FREQ=DAILY', '19700101T090000Z').length).toBe(365);
	expect(rule('FREQ=DAILY;COUNT=3', '20260105T090000Z', '\nEXDATE:20260106T090000Z\nRDATE:20260201T090000Z')).toEqual(['2026-01-05T09:00', '2026-01-07T09:00', '2026-02-01T09:00']);
	expect(rule('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=31')).toEqual([]);
});
it('follows zones and changed repeats', () => {
	expect(starts(make('UID:a\nDTSTART;TZID=Own Zone:20260328T090000\nRRULE:FREQ=DAILY;COUNT=3'))).toEqual(['2026-03-28T08:00', '2026-03-29T07:00', '2026-03-30T07:00']);
	expect(starts(make('UID:a\nDTSTART;TZID=Europe/Paris:20260328T090000\nRRULE:FREQ=DAILY;UNTIL=20260329T070000Z'))).toEqual(['2026-03-28T08:00', '2026-03-29T07:00']);
	expect(starts(make('UID:a\nDTSTART:20260105T090000Z\nRRULE:FREQ=DAILY;COUNT=2', 'UID:a\nRECURRENCE-ID:20260106T090000Z\nDTSTART:20260106T150000Z'))).toEqual(['2026-01-05T09:00', '2026-01-06T15:00']);
	const [day] = readCalendar(make('UID:a\nDTSTART;VALUE=DATE:20260329')).between(new Date(2026, 2, 1), new Date(2026, 3, 1));
	expect([day!.allDay, day!.start.getTime(), day!.end.getTime()]).toEqual([true, new Date(2026, 2, 29).getTime(), new Date(2026, 2, 30).getTime()]);
});

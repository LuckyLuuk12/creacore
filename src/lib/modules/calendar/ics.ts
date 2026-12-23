/** Reads calendars (.ics): events, tasks, repeats and time zones. */

export interface CalendarEvent {
	id: string;
	title: string;
	/** Local time where the app runs. */
	start: Date;
	/** Not included. */
	end: Date;
	allDay: boolean;
	place: string;
	text: string;
	url: string;
	people: string[];
	organizer: string;
	cancelled: boolean;
	repeats: boolean;
}

interface Property {
	name: string;
	params: Record<string, string>;
	value: string;
}
interface Component {
	name: string;
	properties: Property[];
	children: Component[];
}
/** A date and time as written, without a zone: milliseconds as if it were UTC. */
type Wall = number;
interface Source {
	event: Omit<CalendarEvent, 'start' | 'end' | 'id'>;
	uid: string;
	start: Wall;
	length: number;
	zone: Zone;
	rule?: Rule;
	extra: Wall[];
	except: Set<Wall>;
}
export interface Calendar {
	name: string;
	/** Events between two moments, with their repeats. */
	between(from: Date, to: Date): CalendarEvent[];
	/** When the first one is, to open there if there is nothing now. */
	first?: Date;
	count: number;
}

const DAY = 86_400_000;
const unescape = (v: string) => v.replace(/\\([nN,;\\])/g, (_, c: string) => (c.toLowerCase() === 'n' ? '\n' : c));

export function parseComponents(text: string): Component {
	const top: Component = { name: '', properties: [], children: [] };
	const open = [top];
	for (const line of text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
		const m = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):([\s\S]*)$/.exec(line);
		if (!m) continue;
		const name = m[1]!.toUpperCase();
		if (name === 'BEGIN') {
			const next: Component = { name: m[3]!.trim().toUpperCase(), properties: [], children: [] };
			open.at(-1)!.children.push(next);
			open.push(next);
		} else if (name === 'END') {
			if (open.length > 1) open.pop();
		} else {
			const params: Record<string, string> = {};
			for (const p of m[2]!.matchAll(/;([\w-]+)=((?:"[^"]*"|[^";])*)/g)) params[p[1]!.toUpperCase()] = p[2]!.replace(/"/g, '');
			open.at(-1)!.properties.push({ name, params, value: m[3]! });
		}
	}
	return top;
}
const prop = (c: Component, name: string) => c.properties.find((p) => p.name === name);

function wall(value: string): { at: Wall; allDay: boolean; utc: boolean } | undefined {
	const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(value.trim());
	if (!m) return undefined;
	const n = m.slice(1, 7).map((x) => Number(x ?? 0));
	return { at: Date.UTC(n[0]!, n[1]! - 1, n[2]!, n[3], n[4], n[5]), allDay: !m[4], utc: !!m[7] };
}
/** PT1H30M, P2D, -PT15M. */
export function duration(value: string): number {
	const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
	if (!m) return 0;
	const [w, d, h, min, s] = m.slice(2).map((x) => Number(x ?? 0));
	return (m[1] === '-' ? -1 : 1) * (((w! * 7 + d!) * 24 + h!) * 3600 + min! * 60 + s!) * 1000;
}

// ---- time zones -----------------------------------------------------------------

/** The real moment of a time on the clock. */
type Zone = (at: Wall) => number;
const here: Zone = (at) => {
	const d = new Date(at);
	return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
};
const utc: Zone = (at) => at;

function named(id: string): Zone | undefined {
	let format: Intl.DateTimeFormat;
	try {
		format = new Intl.DateTimeFormat('en-US', { timeZone: id, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
	} catch {
		return undefined;
	}
	const clock = (moment: number): Wall => {
		const p = Object.fromEntries(format.formatToParts(moment).map((x) => [x.type, Number(x.value)]));
		return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second);
	};
	return (at) => {
		const guess = at - (clock(at) - at);
		return at - (clock(guess) - guess);
	};
}
const offset = (value: string): number => {
	const m = /^([+-])(\d\d)(\d\d)(\d\d)?$/.exec(value.trim());
	return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0)) * 1000 : 0;
};
/** A zone that the file describes itself, as Outlook writes them. */
function described(zone: Component): Zone {
	const parts = zone.children.map((c) => {
		const start = wall(prop(c, 'DTSTART')?.value ?? '')?.at ?? 0;
		return { start, offset: offset(prop(c, 'TZOFFSETTO')?.value ?? '+0000'), rule: readRule(prop(c, 'RRULE')?.value, start, utc) };
	});
	const cache = new Map<number, { at: Wall; offset: number }[]>();
	return (at) => {
		const year = new Date(at).getUTCFullYear();
		let changes = cache.get(year);
		if (!changes) {
			const [from, to] = [Date.UTC(year - 1, 0, 1), Date.UTC(year + 1, 0, 1)];
			changes = parts
				.flatMap((p) => {
					const found = p.rule ? [...occurrences(p.start, p.rule, from, to)].filter((t) => t >= from) : [p.start];
					return found.map((t) => ({ at: t, offset: p.offset }));
				})
				.sort((a, b) => a.at - b.at);
			cache.set(year, changes);
		}
		return at - (changes.findLast((c) => c.at <= at) ?? changes[0] ?? { offset: 0 }).offset;
	};
}

// ---- repeats --------------------------------------------------------------------

interface Rule {
	every: 'YEARLY' | 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'HOURLY' | 'MINUTELY' | 'SECONDLY';
	interval: number;
	count?: number;
	until?: Wall;
	months: number[];
	days: number[];
	yearDays: number[];
	weeks: number[];
	weekdays: { day: number; nth: number }[];
	positions: number[];
	weekStart: number;
}
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function readRule(text: string | undefined, start: Wall, zone: Zone): Rule | undefined {
	if (!text) return undefined;
	const v = Object.fromEntries(text.split(';').map((p) => [p.split('=')[0]!.trim().toUpperCase(), (p.split('=')[1] ?? '').trim().toUpperCase()]));
	if (!/^(YEARLY|MONTHLY|WEEKLY|DAILY|HOURLY|MINUTELY|SECONDLY)$/.test(v.FREQ ?? '')) return undefined;
	const list = (s?: string) => (s ? s.split(',').map(Number).filter((n) => Number.isInteger(n)) : []);
	const until = wall(v.UNTIL ?? '');
	const rule: Rule = {
		every: v.FREQ as Rule['every'],
		interval: Math.max(1, Math.trunc(Number(v.INTERVAL)) || 1),
		months: list(v.BYMONTH),
		days: list(v.BYMONTHDAY),
		yearDays: list(v.BYYEARDAY),
		weeks: list(v.BYWEEKNO),
		weekdays: [...(v.BYDAY ?? '').matchAll(/([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)/g)].map((m) => ({ day: WEEKDAYS.indexOf(m[2]!), nth: Number(m[1] ?? 0) })),
		positions: list(v.BYSETPOS),
		weekStart: Math.max(0, WEEKDAYS.indexOf(v.WKST ?? 'MO'))
	};
	if (Number(v.COUNT) > 0) rule.count = Number(v.COUNT);
	// "Until" is a real moment, the repeats are on the clock: the difference counts for that zone.
	if (until) rule.until = until.utc ? until.at - (zone(until.at) - until.at) : until.allDay ? until.at + (start % DAY) : until.at;
	return rule;
}

/** The days (at midnight) that a rule names in one of its periods. */
function daysIn(rule: Rule, start: Wall, year: number, month: number, day: number): Wall[] {
	const first = new Date(start);
	const weekday = (at: Wall) => new Date(at).getUTCDay();
	const span = (from: Wall, to: Wall): Wall[] => Array.from({ length: Math.round((to - from) / DAY) }, (_, i) => from + i * DAY);
	const inMonth = (at: Wall) => !rule.months.length || rule.months.includes(new Date(at).getUTCMonth() + 1);
	if (rule.every === 'WEEKLY') {
		const at = Date.UTC(year, month, day);
		const monday = at - ((weekday(at) - rule.weekStart + 7) % 7) * DAY;
		const wanted = rule.weekdays.length ? rule.weekdays.map((w) => w.day) : [first.getUTCDay()];
		return span(monday, monday + 7 * DAY).filter((d) => wanted.includes(weekday(d)) && inMonth(d));
	}
	const monthDay = (list: Wall[]) =>
		list.filter((d) => {
			const date = new Date(d);
			const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
			return rule.days.some((n) => (n > 0 ? n : last + 1 + n) === date.getUTCDate());
		});
	const nthDays = (list: Wall[]) =>
		rule.weekdays.flatMap(({ day: w, nth }) => {
			const same = list.filter((d) => weekday(d) === w);
			return nth ? same.slice(nth > 0 ? nth - 1 : nth, nth > 0 ? nth : nth + 1 || undefined) : same;
		});
	if (rule.every === 'MONTHLY') {
		let list = span(Date.UTC(year, month, 1), Date.UTC(year, month + 1, 1));
		if (!inMonth(list[0]!)) return [];
		if (rule.days.length) list = monthDay(list);
		if (rule.weekdays.length) list = nthDays(list);
		if (!rule.days.length && !rule.weekdays.length) list = list.filter((d) => new Date(d).getUTCDate() === first.getUTCDate());
		return list;
	}
	if (rule.every === 'YEARLY') {
		const from = Date.UTC(year, 0, 1);
		const all = span(from, Date.UTC(year + 1, 0, 1));
		if (rule.yearDays.length) {
			const named = all.filter((_, i) => rule.yearDays.some((n) => (n > 0 ? n - 1 : all.length + n) === i));
			return rule.weekdays.length ? named.filter((d) => rule.weekdays.some((w) => w.day === weekday(d))) : named;
		}
		if (rule.weeks.length) {
			// Week 1 is the first with four days in the year.
			const lead = (weekday(from) - rule.weekStart + 7) % 7;
			const one = from - lead * DAY + (lead > 3 ? 7 * DAY : 0);
			const next = Date.UTC(year + 1, 0, 1);
			const after = (weekday(next) - rule.weekStart + 7) % 7;
			const weeks = Math.round((next - after * DAY + (after > 3 ? 7 * DAY : 0) - one) / (7 * DAY));
			const wanted = rule.weekdays.length ? rule.weekdays.map((w) => w.day) : [first.getUTCDay()];
			return rule.weeks.flatMap((n) => {
				const at = one + ((n > 0 ? n : weeks + 1 + n) - 1) * 7 * DAY;
				return span(at, at + 7 * DAY).filter((d) => wanted.includes(weekday(d)));
			});
		}
		if (!rule.months.length && rule.weekdays.length && !rule.days.length) return nthDays(all);
		const months = rule.months.length ? rule.months : rule.days.length ? Array.from({ length: 12 }, (_, i) => i + 1) : [first.getUTCMonth() + 1];
		return months.flatMap((m) => {
			let list = span(Date.UTC(year, m - 1, 1), Date.UTC(year, m, 1));
			if (rule.days.length) list = monthDay(list);
			if (rule.weekdays.length) list = nthDays(list);
			return rule.days.length || rule.weekdays.length ? list : list.filter((d) => new Date(d).getUTCDate() === first.getUTCDate());
		});
	}
	const at = Date.UTC(year, month, day);
	return (!rule.days.length || monthDay([at]).length) && (!rule.weekdays.length || rule.weekdays.some((w) => w.day === weekday(at))) && inMonth(at) ? [at] : [];
}

/** Every repeat from the start up to `to`; those before `from` may be left out. */
export function* occurrences(start: Wall, rule: Rule, from: Wall, to: Wall): Generator<Wall> {
	const date = new Date(start);
	const time = start - Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
	const end = Math.min(to, rule.until === undefined ? Infinity : rule.until + 1);
	let left = rule.count ?? Infinity;
	const [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
	const small = { HOURLY: 3_600_000, MINUTELY: 60_000, SECONDLY: 1000 }[rule.every as 'HOURLY'];
	const length = small ? small * rule.interval : { YEARLY: 366 * DAY, MONTHLY: 31 * DAY, WEEKLY: 7 * DAY, DAILY: DAY }[rule.every as 'DAILY'] * rule.interval;
	// Without a count the periods long past need no look.
	let i = rule.count === undefined && from > start ? Math.max(0, Math.floor((from - start) / length) - 1) : 0;
	for (let empty = 0; empty < 5000; i++, empty++) {
		let found: Wall[];
		let period: Wall;
		if (small) {
			period = start + i * length;
			const p = new Date(period);
			found = daysIn(rule, start, p.getUTCFullYear(), p.getUTCMonth(), p.getUTCDate()).length ? [period] : [];
		} else {
			const at: [number, number, number] = [y + (rule.every === 'YEARLY' ? i * rule.interval : 0), m + (rule.every === 'MONTHLY' ? i * rule.interval : 0), rule.every === 'YEARLY' || rule.every === 'MONTHLY' ? 1 : d + i * rule.interval * (rule.every === 'WEEKLY' ? 7 : 1)];
			const p = new Date(Date.UTC(...at));
			period = rule.every === 'YEARLY' ? Date.UTC(at[0], 0, 1) : p.getTime() - (rule.every === 'WEEKLY' ? 6 * DAY : 0);
			found = [...new Set(daysIn(rule, start, p.getUTCFullYear(), p.getUTCMonth(), p.getUTCDate()))].sort((a, b) => a - b).map((t) => t + time);
			if (rule.positions.length) found = found.filter((_, n) => rule.positions.some((s) => (s > 0 ? s - 1 : found.length + s) === n));
		}
		if (period >= end) return;
		for (const t of found) {
			if (t < start) continue;
			if (t >= end || left-- <= 0) return;
			empty = 0;
			yield t;
		}
	}
}

// ---- the calendar ---------------------------------------------------------------

export function readCalendar(text: string): Calendar {
	const top = parseComponents(text);
	const calendars = top.children.filter((c) => c.name === 'VCALENDAR');
	if (!calendars.length) throw new Error('There is no calendar in this file');
	const sources: Source[] = [];
	const replaced = new Map<string, Set<number>>();

	for (const calendar of calendars) {
		const zones = new Map(calendar.children.filter((c) => c.name === 'VTIMEZONE').map((c) => [prop(c, 'TZID')?.value.trim() ?? '', c]));
		const known = new Map<string, Zone>();
		const zoneOf = (id: string | undefined): Zone => {
			if (!id) return here;
			let zone = known.get(id);
			if (!zone) {
				const own = zones.get(id);
				zone = named(id) ?? (own?.children.length ? described(own) : named(id.split('/').slice(-2).join('/'))) ?? here;
				known.set(id, zone);
			}
			return zone;
		};
		for (const c of calendar.children) {
			if (c.name !== 'VEVENT') continue;
			const started = prop(c, 'DTSTART');
			const start = started && wall(started.value);
			if (!start) continue;
			const zone = start.allDay ? here : start.utc ? utc : zoneOf(started.params.TZID);
			const ended = prop(c, 'DTEND');
			const end = ended && wall(ended.value);
			const long = prop(c, 'DURATION');
			let length = start.allDay ? DAY : 0;
			if (long) length = duration(long.value);
			else if (end) length = start.allDay ? end.at - start.at : (end.utc ? utc : ended.params.TZID ? zoneOf(ended.params.TZID) : zone)(end.at) - zone(start.at);
			const uid = prop(c, 'UID')?.value ?? String(sources.length);
			/** Dates of the list in the zone of the event. */
			const dates = (name: string): Wall[] =>
				c.properties
					.filter((p) => p.name === name)
					.flatMap((p) => p.value.split(',').map((v) => ({ found: wall(v.split('/')[0]!), id: p.params.TZID })))
					.flatMap(({ found, id }) => {
						if (!found) return [];
						if (found.allDay || (!found.utc && (!id || id === started.params.TZID))) return [found.at];
						// Another zone: the time on this event's clock at that moment.
						const moment = (found.utc ? utc : zoneOf(id))(found.at);
						return [moment + (start.at - zone(start.at))];
					});
			const again = prop(c, 'RECURRENCE-ID');
			const instead = again && wall(again.value);
			if (instead) {
				const moment = (instead.utc ? utc : instead.allDay ? here : again.params.TZID ? zoneOf(again.params.TZID) : zone)(instead.at);
				replaced.set(uid, (replaced.get(uid) ?? new Set()).add(moment));
			}
			const rule = instead ? undefined : readRule(prop(c, 'RRULE')?.value, start.at, zone);
			const person = (p: Property) => p.params.CN || p.value.replace(/^mailto:/i, '');
			const value = (name: string) => unescape(prop(c, name)?.value ?? '').trim();
			const organizer = prop(c, 'ORGANIZER');
			const extra = dates('RDATE');
			sources.push({
				uid: instead ? `${uid} ${instead.at}` : uid,
				start: start.at,
				length: Math.max(0, length),
				zone,
				...(rule && { rule }),
				extra,
				except: new Set(dates('EXDATE')),
				event: {
					title: value('SUMMARY') || 'No title',
					allDay: start.allDay,
					place: value('LOCATION'),
					text: value('DESCRIPTION'),
					url: value('URL'),
					people: c.properties.filter((p) => p.name === 'ATTENDEE').map(person),
					organizer: organizer ? person(organizer) : '',
					cancelled: /^cancelled$/i.test(value('STATUS')),
					repeats: !!rule || extra.length > 0
				}
			});
		}
	}

	return {
		name: unescape(prop(calendars[0]!, 'X-WR-CALNAME')?.value ?? prop(calendars[0]!, 'NAME')?.value ?? ''),
		count: sources.length,
		...(sources.length && { first: new Date(Math.min(...sources.map((s) => s.zone(s.start)))) }),
		between(from, to) {
			const out: CalendarEvent[] = [];
			for (const s of sources) {
				const seen = new Set<number>();
				// A day of room on both sides for the zones.
				const [low, high] = [from.getTime() - s.length - DAY, to.getTime() + DAY];
				const starts = s.rule ? occurrences(s.start, s.rule, low, high) : [s.start];
				for (const list of [starts, s.extra])
					for (const at of list) {
						if (at < low || at > high || s.except.has(at) || seen.has(at)) continue;
						seen.add(at);
						const start = s.zone(at);
						// Whole days follow the calendar, also where the clock changes.
						const end = s.event.allDay ? here(at + s.length) : start + s.length;
						if (start >= to.getTime() || (end <= from.getTime() && !(end === start && start >= from.getTime())) || replaced.get(s.uid)?.has(start)) continue;
						out.push({ ...s.event, id: `${s.uid} ${at}`, start: new Date(start), end: new Date(end) });
						if (out.length >= 20_000) return out;
					}
			}
			return out.sort((a, b) => +a.start - +b.start || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title));
		}
	};
}

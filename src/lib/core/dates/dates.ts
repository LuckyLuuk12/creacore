/** Days as "2026-12-31", which sort as text and have no time zone. */
import { locale as appLocale } from '#lib/i18n/index.ts';
const two = (n: number) => String(n).padStart(2, '0');
const DAY = 86_400_000;

export const isoDay = (year: number, month: number, day: number) => `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}`;
export const toDay = (date: Date) => isoDay(date.getFullYear(), date.getMonth() + 1, date.getDate());
export const today = () => toDay(new Date());

/** A day that exists: not the 31st of February. */
export function isDay(text: string): boolean {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
	if (!m) return false;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export const addDays = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);

/** The same day some months on; the 31st becomes the last day of a shorter month. */
export function addMonths(day: string, months: number): string {
	const [y, m, d] = day.split('-').map(Number) as [number, number, number];
	const at = y * 12 + (m - 1) + months;
	const year = Math.floor(at / 12);
	const month = (at % 12) + 1;
	return isoDay(year, month, Math.min(d, new Date(Date.UTC(year, month, 0)).getUTCDate()));
}

/** 0 is Sunday. */
export const weekday = (day: string) => new Date(Date.parse(day)).getUTCDay();

/** The six weeks a calendar shows for a month. */
export function monthDays(year: number, month: number, firstWeekday: number): string[] {
	const first = isoDay(year, month, 1);
	const from = addDays(first, -((weekday(first) - firstWeekday + 7) % 7));
	return Array.from({ length: 42 }, (_, i) => addDays(from, i));
}

export type DayOrder = 'dmy' | 'mdy' | 'ymd';

/** In which order this system writes dates. */
export function dayOrder(locale: string | undefined = appLocale()): DayOrder {
	const parts = new Intl.DateTimeFormat(locale).formatToParts(new Date(2026, 11, 31)).map((p) => p.type[0]);
	const order = parts.filter((p) => p === 'd' || p === 'm' || p === 'y').join('');
	return order === 'mdy' || order === 'ymd' ? order : 'dmy';
}

export function firstWeekday(locale: string | undefined = appLocale()): number {
	const l = new Intl.Locale(locale ?? new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
	return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1) % 7;
}

const names = (locale: string | undefined, options: Intl.DateTimeFormatOptions, count: number, at: (i: number) => Date) =>
	[undefined === locale ? undefined : locale, 'en'].map((l) => Array.from({ length: count }, (_, i) => new Intl.DateTimeFormat(l, { ...options, timeZone: 'UTC' }).format(at(i)).toLowerCase().replace(/\.$/, '')));
const find = (lists: string[][], word: string) => {
	for (const list of lists) {
		const i = list.findIndex((n) => n.startsWith(word));
		if (i >= 0) return i;
	}
	return -1;
};

/**
 * What a person types for a day: "31-12-2026", "31/12", "31122026", "31 dec",
 * "today", "tomorrow", "friday", "+3", "2w". Without a year it is the next
 * time that day comes.
 */
export function readDay(input: string, from: string, order: DayOrder = dayOrder(), locale: string | undefined = appLocale()): string | undefined {
	const text = input.trim().toLowerCase();
	if (!text) return undefined;
	const ok = (y: number, m: number, d: number) => {
		const day = isoDay(y < 100 ? 2000 + y : y, m, d);
		return isDay(day) ? day : undefined;
	};
	/** Without a year. */
	const next = (m: number, d: number) => {
		const year = Number(from.slice(0, 4));
		const here = ok(year, m, d);
		return here && here >= from ? here : (ok(year + 1, m, d) ?? here);
	};
	const word = { today: 0, now: 0, tomorrow: 1, yesterday: -1 }[text];
	if (word !== undefined) return addDays(from, word);
	const step = /^(\+|-|in )?\s*(\d{1,3})\s*(d|days?|w|weeks?|m|months?)?$/.exec(text);
	if (step && (step[1] || step[3])) {
		const n = Number(step[2]) * (step[1] === '-' ? -1 : 1);
		const unit = step[3]?.[0] ?? 'd';
		return unit === 'm' ? addMonths(from, n) : addDays(from, unit === 'w' ? n * 7 : n);
	}
	const digits = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
	if (digits) {
		const [a, b] = [text.slice(0, 2), text.slice(2, 4)].map(Number) as [number, number];
		const year = Number(text.slice(4));
		return (order === 'ymd' ? ok(Number(digits[1]), Number(digits[2]), Number(digits[3])) : order === 'mdy' ? ok(year, a, b) : ok(year, b, a)) ?? ok(Number(digits[1]), Number(digits[2]), Number(digits[3])) ?? ok(year, b, a);
	}
	const numbers = /^(\d{1,4})[\s./-]+(\d{1,2})(?:[\s./-]+(\d{2,4}))?[.]?$/.exec(text);
	if (numbers) {
		const [a, b] = [Number(numbers[1]), Number(numbers[2])];
		if (numbers[1]!.length === 4) return numbers[3] ? ok(a, b, Number(numbers[3])) : undefined;
		// A day over 12 can only be a day.
		const [m, d] = (order !== 'dmy' && a <= 12) || b > 12 ? [a, b] : [b, a];
		return numbers[3] ? ok(Number(numbers[3]), m, d) : next(m, d);
	}
	const months = names(locale, { month: 'long' }, 12, (i) => new Date(Date.UTC(2026, i, 1)));
	const named = /^(?:(\d{1,2})\.?\s*)?(\p{L}{3,})\.?(?:\s*(\d{1,2}))?(?:[\s,]+(\d{4}))?$/u.exec(text);
	if (!named) return undefined;
	const month = find(months, named[2]!);
	const day = Number(named[1] ?? named[3]);
	if (month >= 0 && day) return named[4] ? ok(Number(named[4]), month + 1, day) : next(month + 1, day);
	if (day) return undefined;
	const wanted = find(names(locale, { weekday: 'long' }, 7, (i) => new Date(Date.UTC(2026, 1, 1 + i))), named[2]!);
	return wanted < 0 ? undefined : addDays(from, (wanted - weekday(from) + 7) % 7 || 7);
}

/** A day for reading: "Today", "Tomorrow", "31 Dec", with the year when it is another one. */
export function showDay(day: string, now: string, locale: string | undefined = appLocale()): string {
	const away = Math.round((Date.parse(day) - Date.parse(now)) / DAY);
	if (away === 0) return 'Today';
	if (away === 1) return 'Tomorrow';
	if (away === -1) return 'Yesterday';
	return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC', ...(day.slice(0, 4) === now.slice(0, 4) ? {} : { year: 'numeric' }) }).format(new Date(Date.parse(day)));
}

/** "9:5", "0930", "9.30 pm" as "09:30". */
export function readTime(input: string): string | undefined {
	const m = /^(\d{1,2})(?:[:.\s]?(\d{1,2}))?\s*(am|pm)?$/.exec(input.trim().toLowerCase());
	if (!m) return undefined;
	let hour = Number(m[1]);
	const minute = Number(m[2] ?? 0);
	if (m[3]) {
		if (hour < 1 || hour > 12) return undefined;
		hour = (hour % 12) + (m[3] === 'pm' ? 12 : 0);
	}
	return hour < 24 && minute < 60 ? `${two(hour)}:${two(minute)}` : undefined;
}

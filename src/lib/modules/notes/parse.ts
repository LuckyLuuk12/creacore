/** What a note says about other notes: its links, tags and tasks, by line. Code and comments do not count. */

export interface NoteLink {
	/** As written: "Note", "folder/Note#Heading", "../a.md". */
	target: string;
	line: number;
}
export interface NoteTag {
	/** Without "#", in lower case: "project/website". */
	tag: string;
	line: number;
}
export interface NoteTask {
	line: number;
	/** The character between the brackets. */
	status: string;
	/** The text without dates and priority. */
	text: string;
	indent: number;
	/** "2026-12-31" */
	due?: string;
	/** 1 is the highest. */
	priority?: 1 | 2 | 3 | 4;
	tags: string[];
	/** From "🆔 12"; shown as #12. */
	number?: number;
	/** Line of the task this one is under. */
	parent?: number;
	/** The line after its description: the indented lines below it. */
	end: number;
}
export interface ParsedNote {
	links: NoteLink[];
	tags: NoteTag[];
	tasks: NoteTask[];
	lines: string[];
}

const TASK = /^((?:\s|>)*)(?:[-*+]|\d+[.)])\s+\[(.)\]\s+(.*)$/;
const TAG = /(?:^|[\s([,;])#([\p{L}\p{N}_/-]*[\p{L}_][\p{L}\p{N}_/-]*)/gu;
const DUE = /(?:📅|🗓️?|\bdue::?)\s*(\d{4}-\d{2}-\d{2})|\[due::\s*(\d{4}-\d{2}-\d{2})\]/u;
const NUMBER = /🆔\s*(\d{1,9})(?![\w-])/u;
const PRIORITY: Record<string, 1 | 2 | 3 | 4> = { '🔺': 1, '⏫': 1, '🔼': 2, '🔽': 3, '⏬': 4 };

const tagsIn = (text: string) => [...text.matchAll(TAG)].map((m) => m[1]!.replace(/\/+$/, '').toLowerCase()).filter(Boolean);

function parseTask(line: number, indent: string, status: string, body: string): NoteTask {
	const due = DUE.exec(body);
	const sign = /🔺|⏫|🔼|🔽|⏬/u.exec(body)?.[0];
	return {
		line,
		status,
		indent: indent.replace(/\t/g, '    ').replace(/>/g, '').length,
		due: due?.[1] ?? due?.[2],
		priority: sign ? PRIORITY[sign] : undefined,
		tags: [...new Set(tagsIn(body))],
		number: Number(NUMBER.exec(body)?.[1]) || undefined,
		end: line + 1,
		text: body
			.replace(DUE, '')
			.replace(NUMBER, '')
			.replace(/(?:✅|➕|🛫|⏳|❌)\s*\d{4}-\d{2}-\d{2}/gu, '')
			.replace(/🔺|⏫|🔼|🔽|⏬/gu, '')
			.replace(/\s{2,}/g, ' ')
			.trim()
	};
}

/** How far a line is indented; a tab counts as four. */
export const indentOf = (line: string) => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length;

/** Finds what is under each task: its description, and the tasks in it. */
function nest(tasks: NoteTask[], lines: string[]): void {
	const open: NoteTask[] = [];
	for (const task of tasks) {
		while (open.length && open.at(-1)!.end <= task.line) open.pop();
		task.parent = open.at(-1)?.line;
		if (/^\s*>/.test(lines[task.line]!)) continue;
		for (let i = task.line + 1; i < lines.length; i++) {
			if (!lines[i]!.trim()) continue;
			if (indentOf(lines[i]!) <= task.indent) break;
			task.end = i + 1;
		}
		if (task.end > task.line + 1) open.push(task);
	}
}

export function parseNote(text: string): ParsedNote {
	const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
	const out: ParsedNote = { links: [], tags: [], tasks: [], lines };
	let start = 0;
	// Front matter: only its tags.
	if (lines[0]?.trim() === '---') {
		const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
		if (end > 0) {
			let inTags = false;
			for (let i = 1; i < end; i++) {
				const key = /^(\w[\w-]*):\s*(.*)$/.exec(lines[i]!);
				if (key) inTags = /^tags?$/i.test(key[1]!);
				if (!inTags) continue;
				const value = key ? key[2]! : (/^\s*-\s*(.+)$/.exec(lines[i]!)?.[1] ?? '');
				for (const tag of value.replace(/[[\]"']/g, '').split(/[,\s]+/)) if (tag) out.tags.push({ tag: tag.replace(/^#/, '').toLowerCase(), line: i });
			}
			start = end + 1;
		}
	}
	let fence: string | undefined;
	let comment = false;
	for (let i = start; i < lines.length; i++) {
		const raw = lines[i]!;
		const mark = /^(?:\s|>)*(`{3,}|~{3,})/.exec(raw)?.[1];
		if (fence) {
			if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = undefined;
			continue;
		}
		if (mark) {
			fence = mark;
			continue;
		}
		let line = raw.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, ' ').replace(/%%.*?%%|<!--.*?--!?>/g, ' ');
		if (comment) {
			const end = /%%|--!?>/.exec(line);
			if (!end) continue;
			line = line.slice(end.index + end[0].length);
			comment = false;
		}
		const open = /%%|<!--/.exec(line);
		if (open) {
			line = line.slice(0, open.index);
			comment = true;
		}
		if (!line) continue;
		const task = TASK.exec(line);
		// From the original line, so that `code` in a task stays readable.
		const whole = task && TASK.exec(raw);
		if (task) out.tasks.push(parseTask(i, task[1]!, task[2]!, whole?.[3] ?? task[3]!));
		for (const m of line.matchAll(/!?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) out.links.push({ target: m[1]!.trim(), line: i });
		const plain = line.replace(/\[\[[^\]]*\]\]/g, ' ');
		for (const m of plain.matchAll(/!?\[[^\]]*\]\(\s*(?:<([^>]+)>|([^)\s]+))[^)]*\)/g)) {
			const target = m[1] ?? m[2]!;
			if (!/^[a-z][a-z0-9+.-]*:|^#|^\/\//i.test(target)) out.links.push({ target: decode(target), line: i });
		}
		for (const tag of tagsIn(plain.replace(/\]\([^)]*\)/g, ' ').replace(/https?:\S+/g, ' '))) out.tags.push({ tag, line: i });
	}
	nest(out.tasks, lines);
	return out;
}

function decode(text: string): string {
	try {
		return decodeURI(text);
	} catch {
		return text;
	}
}

/** Finds the files links point to, as `markdown/vault.ts` does: next to the note first, then the shortest path that ends in the target. */
export class LinkResolver {
	#byName = new Map<string, string[]>();
	#all = new Map<string, string>();

	constructor(files: readonly string[]) {
		for (const file of files) {
			const low = file.toLowerCase();
			this.#all.set(low, file);
			const name = low.slice(low.lastIndexOf('/') + 1);
			const list = this.#byName.get(name);
			if (list) list.push(file);
			else this.#byName.set(name, [file]);
		}
		for (const list of this.#byName.values()) list.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
	}

	resolve(from: string, target: string): string | undefined {
		const name = target.split('#')[0]!.trim().replace(/\\/g, '/');
		if (!name) return from;
		const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/')).split('/') : [];
		for (const candidate of /\.[A-Za-z0-9]{1,6}$/.test(name) ? [name, `${name}.md`] : [`${name}.md`, name]) {
			const parts = candidate.startsWith('/') ? [] : [...folder];
			for (const part of candidate.split('/')) {
				if (part === '..') parts.pop();
				else if (part && part !== '.') parts.push(part);
			}
			const near = this.#all.get(parts.join('/').toLowerCase());
			if (near) return near;
			const wanted = candidate.replace(/^(\.{0,2}\/)+/, '').toLowerCase();
			const found = this.#byName.get(wanted.slice(wanted.lastIndexOf('/') + 1))?.find((f) => f.toLowerCase() === wanted || f.toLowerCase().endsWith(`/${wanted}`));
			if (found) return found;
		}
		return undefined;
	}
}

/** A date as "YYYY-MM-DD", "dddd D MMMM YYYY" and the like; text in [brackets] stays. */
export function formatDate(date: Date, format: string, locale?: string): string {
	const two = (n: number) => String(n).padStart(2, '0');
	const name = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options).format(date);
	const week = () => {
		const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
		d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
		return Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
	};
	const parts: Record<string, () => string> = {
		YYYY: () => String(date.getFullYear()),
		YY: () => String(date.getFullYear()).slice(-2),
		MMMM: () => name({ month: 'long' }),
		MMM: () => name({ month: 'short' }),
		MM: () => two(date.getMonth() + 1),
		M: () => String(date.getMonth() + 1),
		DD: () => two(date.getDate()),
		D: () => String(date.getDate()),
		dddd: () => name({ weekday: 'long' }),
		ddd: () => name({ weekday: 'short' }),
		WW: () => two(week()),
		HH: () => two(date.getHours()),
		mm: () => two(date.getMinutes()),
		ss: () => two(date.getSeconds())
	};
	return format.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|WW|HH|mm|ss/g, (m, text?: string) => text ?? parts[m]!());
}

/** Fills in {{title}}, {{date}}, {{time}} and {{date:FORMAT}}. */
export function fillTemplate(text: string, title: string, now: Date, dateFormat = 'YYYY-MM-DD'): string {
	return text.replace(/\{\{\s*(title|date|time)\s*(?::([^}]+))?\}\}/gi, (_, key: string, format?: string) =>
		key.toLowerCase() === 'title' ? title : formatDate(now, format?.trim() || (key.toLowerCase() === 'date' ? dateFormat : 'HH:mm'))
	);
}

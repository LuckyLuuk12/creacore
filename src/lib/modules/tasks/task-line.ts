/** Changes to one task of a note's text; everything else stays as it was written. */
import { indentOf, type NoteTask } from '#lib/modules/notes/parse.ts';

type At = Pick<NoteTask, 'line' | 'end'>;

const HEAD = /^((?:\s|>)*(?:[-*+]|\d+[.)])\s+\[)(.)(\]\s+)(.*)$/;
const DAY = '\\d{4}-\\d{2}-\\d{2}';
const DUE = new RegExp(`\\s*(?:(?:📅|🗓️?)\\s*${DAY}|\\bdue::?\\s*${DAY}|\\[due::\\s*${DAY}\\])`, 'u');
const SIGN = /\s*(?:🔺|⏫|🔼|🔽|⏬)/u;
const NUMBER = /\s*🆔\s*\d+(?![\w-])/u;
const DONE = new RegExp(`\\s*✅\\s*${DAY}`, 'u');
/** All that is on the line besides its text. */
const EXTRA = new RegExp([DUE, SIGN, NUMBER, new RegExp(`\\s*(?:✅|➕|🛫|⏳|❌)\\s*${DAY}`, 'u')].map((r) => r.source).join('|'), 'gu');

export const setStatus = (line: string, status: string) => line.replace(HEAD, (_, a: string, _s: string, b: string, rest: string) => a + status + b + rest);

/** Changes a part of the line, adds it at the end, or takes it out. */
function setPart(line: string, part: RegExp, text: string | undefined): string {
	if (!part.test(line)) return text ? `${line.trimEnd()} ${text}` : line;
	return line.replace(part, text ? ` ${text}` : '');
}

export function setDue(line: string, due: string | undefined): string {
	const old = DUE.exec(line);
	if (!old) return due ? `${line.trimEnd()} 📅 ${due}` : line;
	// The same way of writing it as before.
	return line.replace(DUE, due ? old[0].replace(/\d{4}-\d{2}-\d{2}/, due) : '');
}

export type Priority = 1 | 2 | 3 | 4;
export const setPriority = (line: string, priority: Priority | undefined) => setPart(line, SIGN, priority && ['', '⏫', '🔼', '🔽', '⏬'][priority]);
export const setNumber = (line: string, number: number) => setPart(line, NUMBER, `🆔 ${number}`);
export const setDone = (line: string, day: string | undefined) => setPart(line, DONE, day && `✅ ${day}`);

/** Another text; dates, priority and number stay. */
export function setText(line: string, text: string): string {
	const clean = text.replace(/\s*\n\s*/g, ' ').trim();
	const m = HEAD.exec(line);
	if (!m || !clean) return line;
	return `${m[1]}${m[2]}${m[3]}${clean}${(m[4]!.match(EXTRA) ?? []).map((e) => ` ${e.trim()}`).join('')}`;
}

/** "Fix it" with "#home" added at the end or taken out. */
export function setTag(text: string, tag: string, on: boolean): string {
	const has = new RegExp(`(^|\\s)#${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_/-])`, 'iu');
	if (on) return has.test(text) ? text : `${text} #${tag}`;
	return text.replace(has, '').replace(/\s{2,}/g, ' ').trim();
}

export function editLine(text: string, line: number, edit: (line: string) => string): string {
	const lines = text.split('\n');
	if (lines[line] === undefined) return text;
	const cr = lines[line].endsWith('\r') ? '\r' : '';
	lines[line] = edit(cr ? lines[line].slice(0, -1) : lines[line]) + cr;
	return lines.join('\n');
}

const common = (lines: readonly string[]) => {
	const full = lines.filter((l) => l.trim());
	let start = /^\s*/.exec(full[0] ?? '')![0];
	for (const l of full) while (!l.startsWith(start)) start = start.slice(0, -1);
	return start;
};

/** The description: the lines under the task, without their indent. */
export function bodyOf(lines: readonly string[], task: At): string {
	const body = lines.slice(task.line + 1, task.end);
	const start = common(body);
	return body.map((l) => (l.trim() ? l.slice(start.length) : '')).join('\n').replace(/^\n+/, '');
}

/** Writes another description under the task. */
export function setBody(text: string, task: At, body: string): string {
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const lines = text.split(/\r?\n/);
	const head = lines[task.line];
	if (head === undefined) return text;
	const m = /^(\s*)([-*+]|\d+[.)])(\s+)/.exec(head);
	if (!m) return text;
	const old = common(lines.slice(task.line + 1, task.end));
	// As the note does it: with a tab, or up to where the text of the task starts.
	const indent = indentOf(old) > indentOf(head) ? old : m[1] + (/^\t/m.test(text) ? '\t' : ' '.repeat(m[2]!.length + 1));
	const next = body.replace(/\r/g, '').replace(/^\n+|\s+$/g, '');
	lines.splice(task.line + 1, task.end - task.line - 1, ...(next ? next.split('\n').map((l) => (l.trim() ? indent + l.trimEnd() : '')) : []));
	return lines.join(eol);
}

/** Adds a line to the description; a link or a small task. */
export const addToBody = (body: string, line: string) => {
	const list = /^\s*(?:[-*+]|\d+[.)])\s/;
	const last = body.trimEnd().split('\n').at(-1) ?? '';
	return !body.trim() ? line : `${body.trimEnd()}${list.test(line) === list.test(last) ? '\n' : '\n\n'}${line}`;
};

export function removeTask(text: string, task: At): string {
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const lines = text.split(/\r?\n/);
	lines.splice(task.line, task.end - task.line);
	return lines.join(eol);
}

/** A new task at the end of a note. */
export function appendTask(text: string, line: string, body = ''): string {
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const start = text.trimEnd() ? `${text.trimEnd()}${eol}${/^\s*(?:[-*+]|\d+[.)])\s/.test(text.trimEnd().split('\n').at(-1)!) || /^(?: {2,}|\t)\S/.test(text.trimEnd().split('\n').at(-1)!) ? '' : eol}` : '';
	const at = start.split('\n').length - 1;
	const out = `${start}${line}${eol}`;
	return body ? setBody(out, { line: at, end: at + 1 }, body) : out;
}

export type DueGroup = 'Late' | 'Today' | 'This week' | 'Later' | 'No date';
export function dueGroup(due: string | undefined, today: string): DueGroup {
	if (!due) return 'No date';
	if (due < today) return 'Late';
	if (due === today) return 'Today';
	const days = (Date.parse(due) - Date.parse(today)) / 86_400_000;
	return days < 7 ? 'This week' : 'Later';
}

/** "#12" as a link to that task, outside code. */
export function linkNumbers(text: string, known: (number: number) => boolean): string {
	return text.replace(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)|(^|[\s(])#(\d{1,9})(?![\w-])/g, (all, code: string | undefined, before: string, n: string) => (code || !known(Number(n)) ? all : `${before}[#${n}](#task-${n})`));
}

/** How a file is linked in a note: "[[folder/Note]]", "[[src/main.ts]]". */
export const linkTo = (file: string) => `[[${file.replace(/\.(md|markdown)$/i, '')}]]`;

import type { Application } from '#lib/app/application.svelte.ts';
import { readText, statPath, writeText } from '#lib/app/native-project.ts';
import { today } from '#lib/core/dates/dates.ts';
import { basename, dirname, join, samePath } from '#lib/core/paths/paths.ts';
import { noteIndex, type NoteIndex } from '#lib/modules/notes/note-index.svelte.ts';
import { parseNote, type NoteTask } from '#lib/modules/notes/parse.ts';
import { applyCodeEdits } from '#lib/modules/text-files/code/commands.ts';
import { isDone, readColumns, type Column } from './columns';
import { addToBody, appendTask, bodyOf, editLine, linkTo, removeTask, setBody, setDone, setDue, setNumber, setPriority, setStatus, setTag, setText, type Priority } from './task-line';

export interface Task extends NoteTask {
	/** The note, relative to the folder. */
	file: string;
	/** Its line as written. */
	raw: string;
	key: string;
	/** The description, without its indent. */
	body: string;
	/** Tasks in its description. */
	subs: { done: number; all: number };
	/** Files and notes it links to. */
	links: { to: string; exists: boolean; line: number }[];
}

/** Changes a note's text for one task in it. */
type Edit = (text: string, task: NoteTask) => string;

/** All tasks of the open folder. The notes are the storage; a change shows at once and is written behind it. */
export class TaskList {
	readonly index: NoteIndex;
	#app: Application;
	/** Changes of a note are written one after the other. */
	#writing = new Map<string, Promise<void>>();

	constructor(app: Application) {
		this.#app = app;
		this.index = noteIndex(app);
	}

	readonly columns: Column[] = $derived.by(() => readColumns(this.#app.settings.get('tasks.columns')));

	readonly all: Task[] = $derived.by(() => {
		const out: Task[] = [];
		for (const [file, note] of this.index.notes) {
			if (!note.tasks.length) continue;
			const links = this.index.links.get(file) ?? [];
			for (const t of note.tasks) {
				const subs = t.end > t.line + 1 ? note.tasks.filter((s) => s.parent === t.line) : [];
				out.push({
					...t,
					file,
					raw: note.lines[t.line]!,
					key: `${file}:${t.line}`,
					body: t.end > t.line + 1 ? bodyOf(note.lines, t) : '',
					subs: { all: subs.length, done: subs.filter((s) => isDone(s.status, this.columns)).length },
					links: links.filter((l) => l.line >= t.line && l.line < t.end)
				});
			}
		}
		return out;
	});

	readonly numbers: ReadonlyMap<number, Task> = $derived(new Map(this.all.filter((t) => t.number).map((t) => [t.number!, t])));
	/** Tags of tasks, the most used first. */
	readonly tags: string[] = $derived.by(() => {
		const count = new Map<string, number>();
		for (const t of this.all) for (const tag of t.tags) count.set(tag, (count.get(tag) ?? 0) + 1);
		return [...count].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
	});

	#nextNumber(): number {
		let max = 0;
		for (const n of this.numbers.keys()) max = Math.max(max, n);
		return max + 1;
	}

	done = (t: NoteTask) => isDone(t.status, this.columns);

	/** Shows a change right away and writes it to the note, in its editor when that is open. */
	change(task: Task, edit: Edit): Promise<void> {
		const known = this.index.notes.get(task.file);
		const number = !task.number && this.#app.settings.get('tasks.numbers') ? this.#nextNumber() : undefined;
		const whole: Edit = (text, t) => edit(number ? editLine(text, t.line, (l) => setNumber(l, number)) : text, t);
		if (known) {
			const at = known.lines[task.line] === task.raw ? known.tasks.find((t) => t.line === task.line) : undefined;
			if (at) this.index.replace(task.file, whole(known.lines.join('\n'), at));
		}
		return this.#queue(task.file, () => this.#write(task, whole));
	}

	#queue(file: string, job: () => Promise<void>): Promise<void> {
		const next = (this.#writing.get(file) ?? Promise.resolve()).then(job).catch(async (error) => {
			this.#app.reportError(error, 'Could not change the task');
			await this.#reread(file);
		});
		this.#writing.set(file, next);
		void next.then(() => this.#writing.get(file) === next && this.#writing.delete(file));
		return next;
	}

	async #reread(file: string) {
		const text = await readText(this.index.path(file)).catch(() => undefined);
		if (text !== undefined) this.index.replace(file, text);
	}

	#open(path: string) {
		return this.#app.documents.all().find((d) => d.resource && samePath(d.resource, path) && typeof (d.model as { text?: unknown }).text === 'string');
	}

	async #write(task: Task, edit: Edit) {
		const path = this.index.path(task.file);
		const open = this.#open(path);
		const text = open ? (open.model as { text: string }).text : await readText(path);
		const lines = text.split(/\r?\n/);
		// The note may have changed meanwhile: the task is where its line is now, if that is certain.
		const line = lines[task.line] === task.raw ? task.line : lines.filter((l) => l === task.raw).length === 1 ? lines.indexOf(task.raw) : -1;
		const at = line < 0 ? undefined : parseNote(text).tasks.find((t) => t.line === line);
		if (!at) {
			await this.#reread(task.file);
			return void this.#app.notifications.warn('The note changed', open?.dirty ? 'It has unsaved changes. Save it, then try again.' : 'Its tasks were read again. Try once more.');
		}
		const next = edit(text, at);
		if (next === text) return;
		const dirty = open?.dirty;
		if (open) {
			await this.#replaceLines(path, lines, next.split(/\r?\n/));
			// A note that was saved stays saved, as when a box is ticked in its preview.
			if (!dirty) await this.#app.documents.save(open.id);
		} else {
			await this.#app.files.beforeWrite(path, 'save');
			await writeText(path, next);
		}
		this.#app.project.notifyChanged([dirname(path)]);
	}

	/** Only the lines that differ, so that the editor keeps its cursor and undo steps stay small. */
	async #replaceLines(path: string, old: string[], next: string[]) {
		let from = 0;
		while (from < old.length && from < next.length && old[from] === next[from]) from++;
		let a = old.length;
		let b = next.length;
		while (a > from && b > from && old[a - 1] === next[b - 1]) (a--, b--);
		// Whole lines with their line break; at the end of the note the break before them.
		const tail = a >= old.length;
		const insert = next.slice(from, b);
		if (!tail) return applyCodeEdits(this.#app, [{ path, range: [from, 0, a, 0], newText: insert.map((l) => `${l}\n`).join('') }]);
		const start: [number, number] = from ? [from - 1, old[from - 1]!.length] : [0, 0];
		const last = old.length - 1;
		return applyCodeEdits(this.#app, [{ path, range: [...start, last, old[last]!.length], newText: from ? insert.map((l) => `\n${l}`).join('') : insert.join('\n') }]);
	}

	move = (t: Task, status: string) =>
		this.change(t, (text, at) =>
			editLine(text, at.line, (l) => {
				const line = setStatus(l, status);
				return this.#app.settings.get('tasks.doneDate') ? setDone(line, /[xX]/.test(status) ? today() : undefined) : line;
			})
		);
	tick = (t: Task, on: boolean) => this.move(t, on ? (this.columns.find((c) => c.done)?.status ?? 'x') : (this.columns.find((c) => !c.done)?.status ?? ' '));
	plan = (t: Task, due: string | undefined) => this.change(t, (text, at) => editLine(text, at.line, (l) => setDue(l, due)));
	rank = (t: Task, priority: Priority | undefined) => this.change(t, (text, at) => editLine(text, at.line, (l) => setPriority(l, priority)));
	rename = (t: Task, words: string) => this.change(t, (text, at) => editLine(text, at.line, (l) => setText(l, words)));
	tag = (t: Task, tag: string, on: boolean) => this.rename(t, setTag(t.text, tag, on));
	describe = (t: Task, body: string) => this.change(t, (text, at) => setBody(text, at, body));
	/** Adds a line to the description. */
	append = (t: Task, line: string) => this.describe(t, addToBody(t.body, line));
	link = (t: Task, files: readonly string[]) => this.describe(t, files.map((f) => `- ${linkTo(f)}`).reduce(addToBody, t.body));
	number = (t: Task) => this.change(t, (text, at) => (at.number ? text : editLine(text, at.line, (l) => (/🆔/u.test(l) ? l : setNumber(l, this.#nextNumber())))));

	remove(t: Task): Promise<void> {
		const known = this.index.notes.get(t.file);
		if (known?.lines[t.line] === t.raw) this.index.replace(t.file, removeTask(known.lines.join('\n'), t));
		return this.#queue(t.file, () => this.#write(t, removeTask));
	}

	/** A new task in the note for new tasks. The first line is its text, further ones its description. */
	async add(input: string, status = ' '): Promise<{ file: string; line: number } | undefined> {
		const app = this.#app;
		const root = app.project.root;
		const [first = '', ...rest] = input.replace(/\r/g, '').trim().split('\n');
		if (!root || !first.trim()) return undefined;
		const file = (app.settings.get('tasks.inbox') || 'Tasks.md').split(/[\\/]/).filter((p) => p && p !== '..' && p !== '.').join('/');
		const path = join(root, ...file.split('/'));
		let line = `- [${status}] ${first.trim()}`;
		if (app.settings.get('tasks.numbers')) line = setNumber(line, this.#nextNumber());
		let added = false;
		await this.#queue(file, async () => {
			const open = this.#open(path);
			if (open?.dirty) return void app.notifications.warn(`"${basename(path)}" has unsaved changes`, 'Save it first.');
			const exists = await statPath(path).catch(() => null);
			const before = exists ? await readText(path) : '# Tasks\n\n';
			if (!exists) await app.files.create(path, false);
			else await app.files.beforeWrite(path, 'save');
			const text = appendTask(before, line, rest.join('\n'));
			await writeText(path, text);
			this.index.replace(file, text);
			app.project.notifyChanged([dirname(path)]);
			added = true;
		});
		const at = added ? this.index.notes.get(file)?.tasks.findLast((t) => t.parent === undefined)?.line : undefined;
		return at === undefined ? undefined : { file, line: at };
	}

	/** Gives every open task without one a number. */
	async numberAll(): Promise<number> {
		let next = this.#nextNumber();
		let count = 0;
		for (const [file, note] of this.index.notes) {
			const tasks = note.tasks.filter((t) => !t.number && t.parent === undefined && !this.done(t) && !/🆔/u.test(note.lines[t.line]!));
			if (!tasks.length) continue;
			const numbers = new Map(tasks.map((t) => [note.lines[t.line]!, next++]));
			await this.#queue(file, async () => {
				const path = this.index.path(file);
				const open = this.#open(path);
				if (open?.dirty) return;
				const text = open ? (open.model as { text: string }).text : await readText(path);
				const lines = text.split(/\r?\n/);
				const out = lines.map((l) => {
					const n = numbers.get(l);
					if (!n) return l;
					numbers.delete(l);
					count++;
					return setNumber(l, n);
				});
				if (open) {
					await this.#replaceLines(path, lines, out);
					await this.#app.documents.save(open.id);
				} else {
					await this.#app.files.beforeWrite(path, 'save');
					await writeText(path, out.join(text.includes('\r\n') ? '\r\n' : '\n'));
				}
				this.index.replace(file, out.join('\n'));
				this.#app.project.notifyChanged([dirname(path)]);
			});
		}
		return count;
	}
}

let shared: { app: Application; list: TaskList } | undefined;
export function taskList(app: Application): TaskList {
	// Outside the editor that asks first: what it derives must outlive that editor.
	if (shared?.app !== app) $effect.root(() => void (shared = { app, list: new TaskList(app) }));
	return shared!.list;
}

/** What to show when the editor opens: set by commands, taken by the editor. */
export const wanted = $state<{ number?: number; at?: { file: string; line: number } }>({});

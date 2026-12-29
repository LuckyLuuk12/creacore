import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '#lib/app/application.svelte.ts';
import { SECRET_FILES } from '#lib/app/inside-folder.ts';
import type { Answer, Ask, Call, Message } from './wire';

/** A folder in memory. `null` is a folder, `{ link }` a link. */
const files = new Map<string, string | null | { link: true }>();
vi.mock('#lib/app/native-project.ts', async (original) => ({
	...(await original<object>()),
	statPath: async (path: string) => {
		const at = files.get(path.replace(/\\/g, '/'));
		return at === undefined ? null : { isDir: at === null, isSymlink: typeof at === 'object' && at !== null, size: typeof at === 'string' ? at.length : 0, modified: 1 };
	},
	readText: async (path: string) => files.get(path.replace(/\\/g, '/')),
	writeText: async (path: string, text: string) => void files.set(path.replace(/\\/g, '/'), text),
	createPath: async (path: string, dir: boolean) => void files.set(path.replace(/\\/g, '/'), dir ? null : '')
}));

let answers: (Partial<Answer> | ((ask: Ask) => Partial<Answer>))[] = [];
let asked: Ask[] = [];
vi.mock('./ask', () => ({
	askModel: async (_: unknown, ask: Ask) => {
		asked.push(ask);
		const next = answers.shift();
		if (!next) throw new Error('No answer left');
		return { role: 'assistant', text: '', calls: [], ...(typeof next === 'function' ? next(ask) : next) };
	}
}));

const { Assistant, withoutPictures } = await import('./assistant.svelte');

const saved = new Map<string, string>();
const values: Record<string, unknown> = {};
let app: Application;
let backups: string[] = [];

beforeEach(() => {
	files.clear();
	files.set('C:/p', null);
	files.set('C:/p/a.txt', 'one\ntwo');
	files.set('C:/p/.env', 'KEY=1');
	saved.clear();
	answers = [];
	asked = [];
	backups = [];
	Object.assign(values, { 'assistant.edits': true, 'assistant.acceptEdits': false, 'assistant.commands': true, 'assistant.pictures': true, 'assistant.context': true, 'assistant.hidden': SECRET_FILES, 'assistant.steps': 5, 'assistant.keep': true, 'assistant.server': false, 'assistant.serverPort': 7411 });
	app = {
		project: { root: 'C:/p', relative: (p: string) => p.replace(/\\/g, '/').replace('C:/p/', ''), notifyChanged: () => undefined },
		settings: { get: (key: string) => values[key] },
		documents: { all: () => [] },
		modules: { isEnabled: () => true },
		files: { beforeWrite: async (p: string) => void backups.push(p) },
		workbench: { isPanelShown: () => true },
		editorArea: { activeView: undefined },
		log: { warn: () => undefined, error: () => undefined },
		storage: { read: async (k: string) => saved.get(k) ?? null, write: async (k: string, v: string) => void saved.set(k, v), delete: async (k: string) => void saved.delete(k) }
	} as unknown as Application;
});

const call = (name: string, input: Record<string, unknown> | undefined, id = 'c1'): Call => ({ id, name, input }) as Call;
const make = () => {
	const a = new Assistant(app);
	a.connections = [{ id: 'x', template: 'custom', name: 'X', style: 'openai', url: 'http://localhost:1/v1', model: 'm' }];
	return a;
};
const results = (messages: readonly Message[]) => messages.flatMap((m) => (m.role === 'results' ? m.results : []));
const waits = async (a: InstanceType<typeof Assistant>) => {
	await vi.waitFor(() => expect(a.approvals.waiting).toHaveLength(1));
	return a.approvals.waiting[0]!;
};

describe('a chat', () => {
	it('reads a file and answers, and is kept', async () => {
		const a = make();
		answers = [{ calls: [call('read_file', { path: 'a.txt' })] }, { text: 'It says one.' }];
		await a.chat.say('What is in a.txt?', false);
		expect(results(a.chat.messages)[0]).toMatchObject({ id: 'c1' });
		expect(results(a.chat.messages)[0]!.text).toMatch(/one\ntwo/);
		expect(a.chat.messages.at(-1)).toMatchObject({ text: 'It says one.' });
		expect(a.chat.busy).toBe(false);
		expect(a.own).toHaveLength(1);
		const b = new Assistant(app);
		await b.open(a.own[0]!);
		expect(b.chat.messages).toHaveLength(4);
		await a.remove([a.own[0]!.id]);
		expect([...saved.keys()].filter((k) => k.startsWith('assistant-chat-'))).toEqual([]);
	});

	it('changes a file only after a yes, with a copy of what it was', async () => {
		const a = make();
		answers = [{ calls: [call('edit_file', { path: 'a.txt', changes: [{ old: 'two', new: 'three' }] })] }, { text: 'Done' }];
		const done = a.chat.say('Change it', false);
		const w = await waits(a);
		expect(w.proposal).toEqual({ kind: 'text', path: 'a.txt', before: 'one\ntwo', after: 'one\nthree' });
		expect(files.get('C:/p/a.txt')).toBe('one\ntwo');
		w.answer(true);
		await done;
		expect(files.get('C:/p/a.txt')).toBe('one\nthree');
		expect(backups).toHaveLength(1);
	});

	it('tells the model why something was refused', async () => {
		const a = make();
		answers = [{ calls: [call('write_file', { path: 'new.txt', text: 'x' })] }, { text: 'Ok' }];
		const done = a.chat.say('Make it', false);
		(await waits(a)).answer(false, 'Use Markdown');
		await done;
		expect(results(a.chat.messages)[0]).toMatchObject({ failed: true, text: expect.stringMatching(/Use Markdown/) });
		expect(files.has('C:/p/new.txt')).toBe(false);
	});

	it('does not write over what changed while the person looked', async () => {
		const a = make();
		answers = [{ calls: [call('edit_file', { path: 'a.txt', changes: [{ old: 'two', new: 'three' }] })] }, { text: 'Ok' }];
		const done = a.chat.say('Change it', false);
		const w = await waits(a);
		files.set('C:/p/a.txt', 'mine\ntwo');
		w.answer(true);
		await done;
		expect(files.get('C:/p/a.txt')).toBe('mine\ntwo');
		expect(results(a.chat.messages)[0]!.failed).toBe(true);
	});

	it('keeps away from hidden and secret files, links, and other folders', async () => {
		files.set('C:/p/link', { link: true });
		files.set('C:/p/my.pem', 'secret');
		files.set('C:/q/x.txt', 'other');
		const paths = ['.env', 'my.pem', 'MY.PEM', 'link', 'link/x', '../q/x.txt', 'C:/q/x.txt', 'C:/p/.env', '.git/config', 'a/../../q/x.txt', '//server/x'];
		values['assistant.acceptEdits'] = true;
		values['assistant.steps'] = 1;
		for (const path of paths)
			for (const [name, input] of [['read_file', { path }], ['write_file', { path, text: 'x' }], ['delete_file', { path }], ['move_file', { from: 'a.txt', to: path }], ['view_image', { path }]] as const) {
				const a = make();
				answers = [{ calls: [call(name, input)] }];
				await a.chat.say('x', false);
				expect(results(a.chat.messages)[0], `${name} ${path}`).toMatchObject({ failed: true });
				expect(results(a.chat.messages)[0]!.text, `${name} ${path}`).not.toMatch(/KEY=1|^secret|^other/);
			}
		expect(files.get('C:/p/.env')).toBe('KEY=1');
		expect(files.get('C:/q/x.txt')).toBe('other');
		expect(files.get('C:/p/my.pem')).toBe('secret');
	});

	it('accepts edits by itself when that is on, but not what can run, is deleted, or is a command', async () => {
		values['assistant.acceptEdits'] = true;
		const a = make();
		answers = [{ calls: [call('write_file', { path: 'sub/new.txt', text: 'x' })] }, { text: 'Ok' }];
		await a.chat.say('Make it', false);
		expect(files.get('C:/p/sub/new.txt')).toBe('x');
		for (const c of [call('write_file', { path: 'run.bat', text: 'x' }), call('delete_file', { path: 'a.txt' }), call('run_command', { command: 'dir' })]) {
			answers = [{ calls: [c] }, { text: 'Ok' }];
			const done = a.chat.say('Go', false);
			(await waits(a)).answer(false);
			await done;
		}
		expect(files.has('C:/p/run.bat')).toBe(false);
		expect(files.has('C:/p/a.txt')).toBe(true);
	});

	it('accepts all edits of this chat after one yes to that', async () => {
		const a = make();
		answers = [{ calls: [call('write_file', { path: '1.txt', text: 'x' }), call('write_file', { path: '2.txt', text: 'x' }, 'c2')] }, { text: 'Ok' }];
		const done = a.chat.say('Make them', false);
		await waits(a);
		a.approvals.trust(a.chat.id);
		await done;
		expect(files.get('C:/p/2.txt')).toBe('x');
		a.approvals.distrust(a.chat.id);
		expect(a.approvals.trusted.size).toBe(0);
	});

	it('leaves out tools that are turned off, also when a model asks for them', async () => {
		values['assistant.edits'] = false;
		values['assistant.commands'] = false;
		const a = make();
		answers = [{ calls: [call('write_file', { path: 'x.txt', text: 'x' }), call('run_command', { command: 'dir' }, 'c2')] }, { text: 'Ok' }];
		await a.chat.say('Go', false);
		expect(asked[0]!.tools.map((x) => x.name)).not.toEqual(expect.arrayContaining(['write_file']));
		expect(asked[0]!.tools.map((x) => x.name)).not.toEqual(expect.arrayContaining(['run_command']));
		expect(results(a.chat.messages).every((r) => r.failed)).toBe(true);
	});

	it('stops after the most steps, and goes on when asked', async () => {
		const a = make();
		const step = { calls: [call('read_file', { path: 'a.txt' })] };
		answers = [step, step, step, step, step, { text: 'Done' }];
		await a.chat.say('Go', false);
		expect(a.chat.paused).toBe(true);
		await a.chat.go();
		expect(a.chat.paused).toBe(false);
		expect(a.chat.messages.at(-1)).toMatchObject({ text: 'Done' });
	});

	it('stops while the person is asked, and every call has a result', async () => {
		const a = make();
		answers = [{ calls: [call('write_file', { path: 'x.txt', text: 'x' }), call('read_file', { path: 'a.txt' }, 'c2')] }];
		const done = a.chat.say('Go', false);
		await waits(a);
		a.chat.stop();
		await done;
		expect(a.approvals.waiting).toHaveLength(0);
		expect(results(a.chat.messages)).toHaveLength(2);
		expect(files.has('C:/p/x.txt')).toBe(false);
	});

	it('has no files any more after another folder was opened', async () => {
		const a = make();
		const chat = a.chat;
		answers = [
			() => {
				(app.project as { root: string }).root = 'C:/q';
				return { calls: [call('read_file', { path: 'x.txt' })] };
			},
			{ text: 'Ok' }
		];
		files.set('C:/q/x.txt', 'other');
		await chat.say('Go', false);
		expect(results(chat.messages)[0]).toMatchObject({ failed: true });
		a.folderChanged();
		expect(a.chat).not.toBe(chat);
	});

	it('shows what went wrong and can try again without saying it twice', async () => {
		const a = make();
		await a.chat.say('Hi', false);
		expect(a.chat.error).toMatch(/No answer left/);
		answers = [{ text: 'Hello' }];
		await a.chat.go();
		expect(a.chat.error).toBeUndefined();
		expect(a.chat.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
	});
});

it('drops pictures when it keeps a chat, and reasoning that builds on them', () => {
	const raw = { connection: 'x', model: 'm', value: [] };
	const kept = withoutPictures([
		{ role: 'user', text: 'x' },
		{ role: 'assistant', text: 'a', calls: [], raw },
		{ role: 'results', results: [{ id: '1', name: 'view_image', text: 'A', picture: { type: 'image/png', data: 'AAAA' } }] },
		{ role: 'assistant', text: 'b', calls: [], raw }
	]);
	expect(JSON.stringify(kept)).not.toContain('AAAA');
	expect(kept[1]).toHaveProperty('raw.connection');
	expect((kept[3] as Answer).raw).toBeUndefined();
});

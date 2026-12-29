import { isUnder } from '#lib/core/paths/paths.ts';
import { openLocation } from '#lib/modules/text-files/code/commands.ts';
import { activeCodeView } from '#lib/modules/text-files/code/views.ts';
import type { Application } from '#lib/app/application.svelte.ts';
import { Access } from './access';
import { never } from './files';
import { capped, number, PATH, string, type Tool } from './tool';

/** The file in front and what is selected in it, when an AI may see it. */
export function inFront(app: Application): { path: string; from: number; to: number; selection: string } | undefined {
	const path = app.editorArea.activeDocument?.resource;
	if (!path || !app.project.root || !isUnder(path, app.project.root)) return undefined;
	let access: Access;
	try {
		access = new Access({ app, approve: never });
	} catch {
		return undefined;
	}
	const name = access.relative(path);
	if (!access.allowed(name)) return undefined;
	const view = activeCodeView(app);
	if (!view) return { path: name, from: 0, to: 0, selection: '' };
	const { from, to } = view.state.selection.main;
	return { path: name, from: view.state.doc.lineAt(from).number, to: view.state.doc.lineAt(to).number, selection: view.state.sliceDoc(from, to) };
}

/** Words of a question that say something. */
const wordsOf = (text: string) => [...new Set(text.toLowerCase().match(/[\p{L}\p{N}.]{3,}/gu) ?? [])].filter((w) => !['the', 'and', 'how', 'can', 'for', 'with', 'what', 'creacore'].includes(w));

/** Entries that hold most of the words, the best first. */
export function bestMatches(entries: readonly string[], question: string, most: number): string[] {
	const words = wordsOf(question);
	return entries
		.map((entry) => {
			const text = entry.toLowerCase();
			return { entry, score: words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0) };
		})
		.filter((e) => e.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, most)
		.map((e) => e.entry);
}

export const appTools: Tool[] = [
	{
		name: 'editor_state',
		kind: 'read',
		description: 'Tells which file is in front in the editor, what is selected in it, and which other files are open.',
		input: { type: 'object', properties: {} },
		about: () => '',
		async run({ app }) {
			const access = new Access({ app, approve: never });
			const front = inFront(app);
			const open = app.documents
				.all()
				.filter((d) => d.resource && isUnder(d.resource, access.root))
				.map((d) => ({ name: access.relative(d.resource!), dirty: d.dirty }))
				.filter((d) => access.allowed(d.name));
			return capped(
				[
					front ? `In front: ${front.path}${front.from ? `, line ${front.from}` : ''}` : 'No file is in front, or it is one you cannot see.',
					...(front?.selection ? [`Selected (lines ${front.from} to ${front.to}):\n${front.selection}`] : []),
					`Open files:\n${open.map((d) => `${d.name}${d.dirty ? ' (not saved)' : ''}`).join('\n') || 'none'}`
				].join('\n\n')
			);
		}
	},
	{
		name: 'open_file',
		kind: 'read',
		description: 'Shows a file to the person in its editor, at a line if you like.',
		input: { type: 'object', properties: { path: PATH, line: number('Line to show, counted from 1.') }, required: ['path'] },
		about: (input) => input.text('path', ''),
		async run({ app }, input) {
			const access = new Access({ app, approve: never });
			const full = await access.path(input.text('path'));
			const line = input.number('line');
			if (line) {
				await access.needText(full);
				await openLocation(app, { path: full, range: [Math.max(0, line - 1), 0, Math.max(0, line - 1), 0] });
			} else await app.run('file.openPath', full);
			return `Opened ${access.relative(full)}.`;
		}
	},
	{
		name: 'about_creacore',
		kind: 'read',
		description: 'Looks up how CreaCore itself works: its features, commands with their shortcuts, and settings. Use it for questions about the app you are in.',
		input: { type: 'object', properties: { question: string('What you want to know, in a few English words, such as "video captions" or "change theme".') }, required: ['question'] },
		about: (input) => input.text('question', ''),
		async run({ app }, input) {
			const question = input.text('question');
			const { TOPICS } = await import('#lib/site/topics.ts');
			const topics = bestMatches(TOPICS.map((t) => `${t.title}: ${t.text} ${t.tips.join(' ')}`), question, 5);
			const commands = bestMatches(
				app.commands
					.all()
					.filter((c) => !c.hideFromPalette)
					.map((c) => `${c.category ? `${c.category}: ` : ''}${c.title}${c.keybinding ? ` (${[c.keybinding].flat().join(' or ')})` : ''}${c.description ? `. ${c.description}` : ''}`),
				question,
				15
			);
			const settings = bestMatches(app.settings.definitions().filter((s) => !s.hidden).map((s) => `${s.category} > ${s.title}${s.description ? `: ${s.description}` : ''}`), question, 10);
			if (!topics.length && !commands.length && !settings.length) return 'Nothing was found. Try other words.';
			return capped(
				[topics.length && `Features:\n${topics.join('\n')}`, commands.length && `Commands (Mod is Ctrl, or Command on a Mac; all are in the command palette, Mod+Shift+P):\n${commands.join('\n')}`, settings.length && `Settings:\n${settings.join('\n')}`]
					.filter(Boolean)
					.join('\n\n')
			);
		}
	},
	{
		name: 'run_command',
		kind: 'run',
		description: 'Runs one command in the shell of the system, in the open folder, and gives what it writes. The person sees the exact command and is always asked. Not for programs that keep running or ask questions. Prefer the other tools for reading and changing files.',
		input: { type: 'object', properties: { command: string('The command, on one line.'), seconds: number('When to stop it. 120 without it, 1800 at most.') }, required: ['command'] },
		about: (input) => input.text('command', ''),
		async run({ app, signal, approve }, input) {
			const access = new Access({ app, approve });
			const command = input.text('command').trim();
			if (!command) throw new Error('There is no command.');
			// These would show another command than the one that runs.
			if (command.length > 8000 || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(command)) throw new Error('A command has to be one line of plain text.');
			await approve({ proposal: { kind: 'command', command, folder: access.root }, always: true });
			if (app.project.root !== access.root) throw new Error('The person opened another folder.');
			const { invoke } = await import('#lib/core/platform/backend.ts');
			const id = crypto.randomUUID();
			const cancel = () => void invoke('ai_cancel', { id }).catch(() => undefined);
			signal.addEventListener('abort', cancel, { once: true });
			try {
				const seconds = Math.min(1800, Math.max(1, Math.round(input.number('seconds') ?? 120)));
				const { code, output, stopped } = await invoke<{ code: number | null; output: string; stopped: boolean }>('ai_run', { id, command, folder: access.root, seconds });
				return `${stopped ? `[Stopped${signal.aborted ? ' by the person' : ` after ${seconds} seconds`}]` : `[Ended with code ${code ?? 'unknown'}]`}\n${capped(output) || '[It wrote nothing.]'}`;
			} finally {
				signal.removeEventListener('abort', cancel);
			}
		}
	}
];

import { listFiles, statPath } from '#lib/app/native-project.ts';
import { dirname, isUnder } from '#lib/core/paths/paths.ts';
import { t } from '#lib/i18n/index.ts';
import { canRun } from '#lib/modules/live-share/protocol.ts';
import { filePatterns, pathMatcher, searchText, toRegExp, type SearchQuery } from '#lib/modules/search/query.ts';
import { runSearch, type FileMatches } from '#lib/modules/search/run.ts';
import { Access, makeFolders } from './access';
import { applyChanges, linesOf } from './texts';
import { boolean, capped, MOST_TEXT, number, PATH, string, type Tool } from './tool';

const MOST_NAMES = 1500;
const MOST_FOUND = 200;

export const fileTools: Tool[] = [
	{
		name: 'list_files',
		kind: 'read',
		description: 'Lists the files in the open folder, or in a folder in it, with its subfolders. Hidden files are left out.',
		input: { type: 'object', properties: { folder: string('Path of a folder in the open folder. Leave it out for all files.'), match: string('Only files whose path matches, such as *.md or src/*.ts. Several can be given with commas.') } },
		about: (input) => input.maybe('folder') ?? input.maybe('match') ?? '',
		async run({ app }, input) {
			const access = new Access({ app, approve: never });
			const folder = await access.folder(input.maybe('folder'));
			const { files, truncated } = await listFiles(folder, { exclude: app.settings.get('explorer.exclude') ?? [], root: access.root });
			const start = folder === access.root ? '' : `${access.relative(folder)}/`;
			const match = input.maybe('match');
			const wanted = match ? pathMatcher(filePatterns(match)) : () => true;
			const found = files.map((f) => start + f.replace(/\\/g, '/')).filter((f) => access.allowed(f) && wanted(f));
			if (!found.length) return 'There are no such files.';
			const more = found.length - MOST_NAMES;
			return capped(found.sort().slice(0, MOST_NAMES).join('\n') + (more > 0 || truncated ? `\n[${more > 0 ? more : 'There are'} more files. Give a folder or a match.]` : ''));
		}
	},
	{
		name: 'read_file',
		kind: 'read',
		description: 'Reads a text file as it is now, with changes in the editor that are not saved yet. Long files come in parts: ask for the next lines.',
		input: { type: 'object', properties: { path: PATH, from_line: number('First line, counted from 1.'), to_line: number('Last line.') }, required: ['path'] },
		about: (input) => input.text('path', ''),
		async run({ app }, input) {
			const access = new Access({ app, approve: never });
			const text = await access.needText(await access.path(input.text('path')));
			return text ? linesOf(text, input.number('from_line'), input.number('to_line'), MOST_TEXT) : '[The file is empty.]';
		}
	},
	{
		name: 'search_text',
		kind: 'read',
		description: 'Searches in all text files of the open folder. Gives path, line number and line of each place.',
		input: {
			type: 'object',
			properties: { text: string('What to look for.'), regex: boolean('The text is a regular expression.'), match_case: boolean('Capital letters count.'), files: string('Only in files that match, such as *.ts, docs/*.md') },
			required: ['text']
		},
		about: (input) => input.text('text', ''),
		async run({ app, signal }, input) {
			const access = new Access({ app, approve: never });
			const query: SearchQuery = { pattern: input.text('text'), regex: input.flag('regex'), matchCase: input.flag('match_case'), wholeWord: false };
			if (!query.pattern) throw new Error('There is nothing to look for.');
			if (query.regex) toRegExp(query);
			const found: string[] = [];
			const enough = new AbortController();
			const add = ({ path, matches }: FileMatches) => {
				const name = access.relative(path);
				if (!access.allowed(name)) return;
				for (const m of matches) {
					if (found.length >= MOST_FOUND) return enough.abort();
					found.push(`${name}:${m.line + 1}: ${m.preview.trim()}`);
				}
			};
			const open = app.documents.all().filter((d) => d.dirty && d.resource && isUnder(d.resource, access.root) && typeof (d.model as { text?: unknown }).text === 'string');
			const include = filePatterns(input.text('files', ''));
			const included = include.length ? pathMatcher(include) : () => true;
			for (const d of open) if (included(access.relative(d.resource!))) add({ path: d.resource!, matches: searchText((d.model as { text: string }).text, query, MOST_FOUND) });
			const exclude = ['.git', ...(app.settings.get('explorer.exclude') ?? []), ...(app.settings.get('search.exclude') ?? [])];
			await runSearch(query, { root: access.root, include, exclude, useIgnoreFiles: true, skip: open.map((d) => d.resource!) }, AbortSignal.any([signal, enough.signal, AbortSignal.timeout(60_000)]), add).catch((error: unknown) => {
				if (!enough.signal.aborted) throw error;
			});
			if (!found.length) return 'Nothing was found.';
			return capped(found.join('\n') + (enough.signal.aborted ? `\n[Only the first ${MOST_FOUND} are shown. Search for something more exact.]` : ''));
		}
	},
	{
		name: 'edit_file',
		kind: 'edit',
		description: 'Changes parts of a text file: each old text is replaced by a new one. Read the file first and copy the old text exactly; it has to be in the file once. The person sees the change and accepts it or not.',
		input: {
			type: 'object',
			properties: {
				path: PATH,
				changes: {
					type: 'array',
					items: { type: 'object', properties: { old: string('Text that is in the file now.'), new: string('Text to put there. Empty to remove the old text.'), all: boolean('Replace it everywhere in the file.') }, required: ['old', 'new'] }
				}
			},
			required: ['path', 'changes']
		},
		about: (input) => input.text('path', ''),
		async run(context, input) {
			const access = new Access(context);
			const full = await access.path(input.text('path'));
			const before = await access.needText(full);
			return access.write(full, before, applyChanges(before, input.items('changes').map((c) => ({ old: c.text('old'), new: c.text('new', ''), all: c.flag('all') }))));
		}
	},
	{
		name: 'write_file',
		kind: 'edit',
		description: 'Makes a text file, or replaces everything in it. For a small change to a file that is there, use edit_file. The person sees the text and accepts it or not.',
		input: { type: 'object', properties: { path: PATH, text: string('Everything that is to be in the file.') }, required: ['path', 'text'] },
		about: (input) => input.text('path', ''),
		async run(context, input) {
			const access = new Access(context);
			const full = await access.path(input.text('path'));
			return access.write(full, await access.text(full), input.text('text'));
		}
	},
	{
		name: 'move_file',
		kind: 'edit',
		description: 'Renames a file or folder, or moves it to another folder in the open folder.',
		input: { type: 'object', properties: { path: PATH, to: string('The new path, with its name.') }, required: ['path', 'to'] },
		about: (input) => input.text('path', ''),
		async run(context, input) {
			const access = new Access(context);
			const from = await access.path(input.text('path'));
			const to = await access.path(input.text('to'));
			if (!(await statPath(from).catch(() => null))) throw new Error('There is no such file.');
			const [a, b] = [access.relative(from), access.relative(to)];
			if (isUnder(to, from) && a !== b && a.toLowerCase() !== b.toLowerCase()) throw new Error('A folder cannot go into itself.');
			const taken = async () => a.toLowerCase() !== b.toLowerCase() && !!(await statPath(to).catch(() => null));
			if (await taken()) throw new Error(`${b} exists already.`);
			// Another ending can make it something that runs.
			await access.ask(t('Move {0}', a), a, [t('To: {0}', b)], canRun(a) || canRun(b));
			if (await taken()) throw new Error(`${b} exists already.`);
			await access.path(b);
			await makeFolders(context.app, dirname(to));
			if (!(await context.app.files.rename(from, to, { participants: false }))) throw new Error('It was not moved.');
			return `Moved ${a} to ${b}.`;
		}
	},
	{
		name: 'delete_file',
		kind: 'edit',
		description: 'Moves a file or folder to the trash. The person is always asked.',
		input: { type: 'object', properties: { path: PATH }, required: ['path'] },
		about: (input) => input.text('path', ''),
		async run(context, input) {
			const access = new Access(context);
			const full = await access.path(input.text('path'));
			const entry = await statPath(full).catch(() => null);
			if (!entry) throw new Error('There is no such file.');
			const path = access.relative(full);
			const lines = entry.isDir ? [t('A folder with {0} files', (await listFiles(full, { showHidden: true })).files.length)] : [];
			await access.ask(t('Delete {0}', path), path, [...lines, t('It goes to the trash.')], true);
			await access.path(path);
			await context.app.files.delete([full]);
			return `Moved ${path} to the trash.`;
		}
	}
];

/** For tools that only read. */
export const never = () => Promise.reject(new Error('This does not change anything.'));

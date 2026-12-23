import type { Application } from '#lib/app/application.svelte.ts';
import { copyPath, ensureFolder, pickFolder, readText, statPath, writeText } from '#lib/app/native-project.ts';
import { basename, dirname, isUnder, join } from '#lib/core/paths/paths.ts';
import { folderFiles } from './sources';
import { FILTERS, folderName, globMatches, MANIFEST } from './template';
import { ownFolder, templatesState } from './templates.svelte';

const json = (value: unknown) => `${JSON.stringify(value, null, '\t')}\n`;

/** The folder with own templates. Asks for one where there is no Documents folder. */
async function needOwnFolder(app: Application): Promise<string | undefined> {
	const folder = await ownFolder(app);
	if (folder) return folder;
	const picked = await pickFolder('Folder for your templates');
	if (picked) app.settings.set('templates.folder', picked);
	return picked;
}

/** Files that are likely to have passwords in them. */
export const isPrivate = (path: string): boolean => /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.npmrc|\.netrc|id_(rsa|ed25519)|[^/]*\.(pem|key|p12|pfx|jks|keystore))$/i.test(path);

/** Results of builds, by the file next to them that says so. */
export function buildFolders(paths: readonly string[]): string[] {
	const has = (name: string) => paths.some((p) => p === name || p.endsWith(`/${name}`));
	return [...(has('Cargo.toml') ? ['target'] : []), ...(has('gradlew') || has('build.gradle') || has('build.gradle.kts') ? ['build', 'run'] : []), ...(has('package.json') ? ['dist', '.expo'] : [])];
}

/** Puts the name of the new project where the old name stands, in the same way of writing: my-app, my_app, MyApp. */
export function nameSwap(old: string): { swap: (text: string) => string; folder: string; forms: string[] } {
	const ways = ['kebab', 'snake', 'pascal'].map((way) => ({ way, text: FILTERS[way]!(old) }));
	const places = new Map([[old, ways.find((w) => w.text === old)?.way]]);
	for (const { way, text } of ways) if (!places.has(text) && text !== 'project') places.set(text, way);
	const place = (text: string) => {
		const way = places.get(text);
		return way ? `{{name.${way}}}` : '{{name}}';
	};
	const forms = [...places.keys()].sort((a, b) => b.length - a.length);
	// Not in the middle of other words.
	const found = new RegExp(`(?<![A-Za-z0-9])(?:${forms.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![a-z0-9])`, 'g');
	return { swap: (text) => text.replace(found, place), folder: place(old), forms: forms.filter((f) => f !== old) };
}

/** Makes a template out of a folder. */
export async function saveAsTemplate(app: Application, from: string | undefined): Promise<void> {
	const source = from ?? (await pickFolder('Folder to make a template of'));
	if (!source) return;
	const own = await needOwnFolder(app);
	if (!own) return;
	if (isUnder(own, source)) return void app.notifications.warn('This folder cannot be a template', 'Your templates are inside it.');
	const old = basename(source);
	const name = (await app.dialogs.prompt({ title: 'Save Folder as Template', message: `A copy of "${old}" goes to your templates, without packages, build results and git history.`, value: old, okLabel: 'Next', validate: (v) => (folderName(v) ? undefined : 'Type a name.') }))?.trim();
	if (!name) return;
	const target = join(own, folderName(name));
	if (await statPath(target).catch(() => null)) return void app.notifications.warn(`You have a template "${name}" already`);
	const files = await folderFiles(source);
	const built = buildFolders(files.paths);
	const paths = files.paths.filter((p) => !isPrivate(p) && !built.some((b) => globMatches(`**/${b}/**`, p)));
	const left = files.paths.filter(isPrivate);
	const { swap, folder, forms } = nameSwap(old);
	const answer = await app.dialogs.confirm({
		title: `Replace "${old}" by the name of the new project?`,
		message: `Everywhere it stands in the ${paths.length} files and their names, ${forms.length ? `also written as ${forms.join(' or ')}` : 'exactly as written here'}. You can change it later in the template.${left.length ? ` Left out, as they may have passwords: ${left.slice(0, 5).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''}.` : ''}`,
		buttons: [
			{ id: 'replace', label: 'Replace', kind: 'primary' },
			{ id: 'keep', label: 'Keep As It Is' },
			{ id: 'cancel', label: 'Cancel' }
		],
		cancelId: 'cancel'
	});
	if (answer === 'cancel') return;
	const replace = answer === 'replace';
	await app.notifications.withProgress({ title: `Saving "${name}"` }, async (progress) => {
		await ensureFolder(target);
		let done = 0;
		/** Files with signs of their own that look like ours. */
		const plain: string[] = [];
		for (const path of paths) {
			if (path === MANIFEST) continue;
			const text = replace ? await files.text(path) : undefined;
			const foreign = !!text && /\{\{\s*(#if\s|\/if)/.test(text);
			if (foreign) plain.push(path);
			const to = join(target, ...(replace && !foreign ? swap(path) : path).split('/'));
			await ensureFolder(dirname(to));
			const swapped = foreign || text === undefined ? text : swap(text);
			if (swapped !== undefined && swapped !== text) await writeText(to, swapped);
			else await copyPath(join(source, ...path.split('/')), to);
			progress.report({ fraction: ++done / paths.length, message: path });
		}
		const had = paths.includes(MANIFEST) ? await readText(join(source, MANIFEST)) : undefined;
		await writeText(
			join(target, MANIFEST),
			had ?? json({ name, description: '', category: 'My Templates', fields: [{ id: 'name', label: 'Name', default: old }], ...(replace ? { folder, ...(plain.length ? { plain } : {}) } : { plain: ['**'] }) })
		);
	});
	await templatesState.service?.load();
	app.notifications.notify({ severity: 'success', title: `"${name}" is a template now`, actions: [{ label: 'Edit the Form', run: () => void app.run('file.openPath', join(target, MANIFEST)) }] });
}

const EXAMPLE = {
	name: 'My Template',
	description: 'What it is for.',
	category: 'My Templates',
	fields: [
		{ id: 'name', label: 'Name', default: 'My Project' },
		{ id: 'author', label: 'Author', required: false },
		{ id: 'license', label: 'License', type: 'choice', options: ['MIT', 'None'] },
		{ id: 'notes', label: 'With a file for notes', type: 'boolean', default: true }
	],
	only: { 'NOTES.md': 'notes' },
	commands: [],
	folder: '{{name.kebab}}',
	open: 'README.md'
};
const README = `# {{name}}
{{#if author}}

By {{author}}.
{{/if}}
{{#if license != None}}

License: {{license}}
{{/if}}
`;

/** A small example to change into something of one's own. */
export async function newTemplate(app: Application): Promise<void> {
	const own = await needOwnFolder(app);
	if (!own) return;
	const name = (await app.dialogs.prompt({ title: 'New Template', message: 'It starts as a small example with a form. Add your own files to its folder.', value: 'My Template', okLabel: 'Make', validate: (v) => (folderName(v) ? undefined : 'Type a name.') }))?.trim();
	if (!name) return;
	const target = join(own, folderName(name));
	if (await statPath(target).catch(() => null)) return void app.notifications.warn(`You have a template "${name}" already`);
	await ensureFolder(target);
	await writeText(join(target, MANIFEST), json({ ...EXAMPLE, name }));
	await writeText(join(target, 'README.md'), README);
	await writeText(join(target, 'NOTES.md'), '# Notes for {{name}}\n');
	await templatesState.service?.load();
	await app.run('file.openPath', join(target, MANIFEST));
}

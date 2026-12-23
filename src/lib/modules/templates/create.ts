import type { Application } from '#lib/app/application.svelte.ts';
import { createPath, deletePaths, ensureFolder, git, listDir, statPath, writeBytes, writeText } from '#lib/app/native-project.ts';
import { dirname, join } from '#lib/core/paths/paths.ts';
import { isMobile, isTauri } from '#lib/core/platform/platform.ts';
import type { TemplateFiles } from './sources';
import { fill, folderName, holds, planFiles, problem, render, resolveValues, safePath, type Manifest, type Values } from './template';
import { latestVersion } from './versions';

const GRADLE = '9.9.4';
/** From https://gradle.org/release-checksums: Gradle's own script checks the download against it. */
const GRADLE_SHA = 'b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b';

/** Pieces that several templates need, and that are not only text. */
async function piece(name: string, values: Values): Promise<Record<string, string | Uint8Array>> {
	if (name === 'gradle-wrapper') {
		const [script, batch, jar] = await Promise.all([import('./gradle/gradlew.txt?raw'), import('./gradle/gradlew-bat.txt?raw'), import('./gradle/gradle-wrapper.jar?url')]);
		const lines = (text: string) => text.replace(/\r\n/g, '\n');
		return {
			gradlew: lines(script.default),
			// Windows needs its own line ends here.
			'gradlew.bat': lines(batch.default).replaceAll('\n', '\r\n'),
			'gradle/wrapper/gradle-wrapper.jar': new Uint8Array(await (await fetch(jar.default)).arrayBuffer()),
			'gradle/wrapper/gradle-wrapper.properties': [
				'distributionBase=GRADLE_USER_HOME',
				'distributionPath=wrapper/dists',
				`distributionSha256Sum=${GRADLE_SHA}`,
				`distributionUrl=https\\://services.gradle.org/distributions/gradle-${GRADLE}-bin.zip`,
				'networkTimeout=10000',
				'validateDistributionUrl=true',
				'zipStoreBase=GRADLE_USER_HOME',
				'zipStorePath=wrapper/dists',
				''
			].join('\n')
		};
	}
	if (name === 'creacore-plugin') {
		const [manifest, main, types] = await Promise.all([
			import('#lib/modules/plugin-host/template/creacore.json?raw'),
			import('#lib/modules/plugin-host/template/main.js?raw'),
			import('#lib/modules/plugin-host/template/creacore.txt?raw')
		]);
		return { 'creacore.json': manifest.default.replace('"word-count"', JSON.stringify(values.name)), 'main.js': main.default, 'creacore.d.ts': types.default };
	}
	throw new Error(`The template asks for "${name}", which this version of CreaCore does not have.`);
}

/** The folder a project gets. Undefined when the name gives none. */
export function projectFolder(manifest: Manifest, form: Values, parent: string): string | undefined {
	const name = folderName(render(manifest.folder, form));
	return name && parent ? join(parent, name) : undefined;
}

export interface Created {
	folder: string;
	/** The file to show first. */
	open?: string;
	values: Values;
}

/** Makes the project. When something goes wrong, what was made goes to the recycle bin. */
export async function createProject(app: Application, manifest: Manifest, files: TemplateFiles, form: Values, options: { parent: string; git: boolean; lookup: boolean }, report: (message: string, fraction?: number) => void): Promise<Created> {
	for (const field of manifest.fields) {
		const wrong = holds(field.when, form) && problem(field, form[field.id] ?? '');
		if (wrong) throw new Error(`${field.label}: ${wrong}`);
	}
	const folder = projectFolder(manifest, form, options.parent);
	if (!folder) throw new Error('Choose a name and a folder first.');
	const there = await statPath(folder).catch(() => null);
	if (there && (!there.isDir || (await listDir(folder, { showHidden: true })).length)) throw new Error(`"${folder}" exists already. Choose another name.`);

	report('Looking up versions');
	const values = await resolveValues(manifest, form, async (source, version) => (options.lookup ? latestVersion(source, version) : undefined));
	for (const [id, value] of Object.entries(manifest.values)) {
		if (typeof value === 'object' && !Array.isArray(value) && !values[id]) throw new Error(`The version of ${id} could not be looked up. Is there an internet connection?`);
	}
	const plan = planFiles(manifest, files.paths, values);
	const taken = new Set(plan.map((f) => f.path.toLowerCase()));
	const extra: [string, () => Promise<string | Uint8Array>][] = [];
	const add = (path: string, make: () => Promise<string | Uint8Array>) => {
		if (!taken.has(safePath(path).toLowerCase())) extra.push([path, make]);
	};
	for (const name of manifest.include) for (const [path, contents] of Object.entries(await piece(name, values))) add(path, async () => contents);
	for (const icon of manifest.icons) {
		if (holds(icon.when, values)) add(fill(icon.path, values), async () => (await import('./app-icon')).appIcon(values.name ?? '', icon));
	}

	try {
		if (!there) await createPath(folder, true);
		const at = (path: string) => join(folder, ...path.split('/'));
		const folders = new Set([...plan.map((f) => f.path), ...extra.map(([path]) => path)].map((path) => dirname(at(path))));
		for (const f of [...folders].sort()) await ensureFolder(f);
		let done = 0;
		const work = plan.map((file) => async () => {
			const text = file.plain ? undefined : await files.text(file.from);
			let filled: string | undefined;
			try {
				filled = text === undefined ? undefined : render(text, values);
			} catch (error) {
				throw new Error(`${file.from}: ${(error as Error).message}`);
			}
			// Unchanged files are copied, which keeps the right to run them.
			if (filled === undefined || filled === text) await files.copy(file.from, at(file.path));
			else await writeText(at(file.path), filled);
			report(file.path, ++done / (plan.length + 1));
		});
		const workers = Array.from({ length: 6 }, async () => {
			try {
				for (let next = work.shift(); next; next = work.shift()) await next();
			} catch (error) {
				// The others stop too, before what is there gets deleted.
				work.length = 0;
				throw error;
			}
		});
		for (const result of await Promise.allSettled(workers)) if (result.status === 'rejected') throw result.reason;
		for (const [path, make] of extra) {
			const contents = await make();
			await (typeof contents === 'string' ? writeText(at(path), contents) : writeBytes(at(path), contents));
		}
	} catch (error) {
		if (!there) await deletePaths([folder], !isTauri()).catch(() => undefined);
		throw error;
	}
	if (options.git) {
		await git.remote(folder, 'init').catch((error) => app.notifications.warn('No git repository was made', error instanceof Error ? error.message : String((error as { message?: string }).message ?? error)));
	}
	const first = manifest.open === undefined ? undefined : render(manifest.open, values);
	return { folder, open: first ? join(folder, ...safePath(first).split('/')) : undefined, values };
}

/** One line that runs the commands one after the other, and stops when one fails. */
export function inOneLine(commands: readonly string[], shell: string): string {
	// Windows PowerShell does not know &&; its successor does.
	return /(^|[\\/])powershell(\.exe)?\b/i.test(shell) ? commands.reduceRight((rest, c) => (rest ? `${c}; if ($?) { ${rest} }` : c), '') : commands.join(' && ');
}

/** Runs what the person approved in the terminal, in the folder of the project. */
export async function runCommands(app: Application, commands: string[], folder: string): Promise<void> {
	if (!commands.length || !isTauri() || isMobile) return;
	const [{ TERMINAL_PANEL }, { terminalState }, { defaultShell }] = await Promise.all([import('#lib/modules/terminal/index.ts'), import('#lib/modules/terminal/state.svelte.ts'), import('#lib/app/native.ts')]);
	app.workbench.showPanel(TERMINAL_PANEL);
	await app.modules.activate('terminal');
	const shell = app.settings.get('terminal.shell') || (await defaultShell());
	await terminalState.service?.run(inOneLine(commands, shell), folder);
}

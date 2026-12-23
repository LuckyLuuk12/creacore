import type { Application } from '#lib/app/application.svelte.ts';
import { readText } from '#lib/app/native-project.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';
import { join } from '#lib/core/paths/paths.ts';
import { diagnostics, type CodeDiagnostic } from '#lib/modules/text-files/code/features.svelte.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { checkFile, known, type Problem } from './check';
import { formatOf, indexOf, locate, namesIn, type Resource } from './pack';

const OPEN = 'datapacks:open';
const WHOLE = 'datapacks:whole';
const WAIT = 500;
const LONGEST = 2_000_000;

function shown(text: string, problems: Problem[]): CodeDiagnostic[] {
	const starts = [0];
	for (const m of text.matchAll(/\r\n|\r|\n/g)) starts.push(m.index + m[0].length);
	let line = 0;
	const place = (at: number): [number, number] => {
		while (line > 0 && starts[line]! > at) line--;
		while (line + 1 < starts.length && starts[line + 1]! <= at) line++;
		return [line, at - starts[line]!];
	};
	return problems.slice(0, 500).map((p) => ({ range: [...place(p.from), ...place(p.to)], severity: 1, message: p.message, source: 'datapack' }));
}
async function problemsOf(text: string, root: string, resource: Resource): Promise<CodeDiagnostic[]> {
	if (resource.kind === 'structure' || text.length > LONGEST) return [];
	const pack = await indexOf(root);
	// What was typed and not saved yet makes names too.
	const own = resource.kind === 'function' ? namesIn([text]) : undefined;
	const all = own ? { ...pack, objectives: [...pack.objectives, ...own.objectives], teams: [...pack.teams, ...own.teams], bossbars: [...pack.bossbars, ...own.bossbars], unsure: [...(pack.unsure ?? []), ...own.unsure] } : pack;
	return shown(text, await checkFile(text, resource, await known(all, await formatOf(root))));
}

/** Warns in open files of datapacks about names that nothing has. */
export function watchNames(app: Application): Disposable {
	let round = $state(0);
	const marked = new Set<string>();
	const clear = (path: string) => {
		diagnostics.set(OPEN, path, []);
		marked.delete(path);
	};
	const stop = $effect.root(() => {
		$effect(() => {
			const on = app.settings.get('datapacks.check');
			void round;
			const documents = on ? app.documents.all() : [];
			const open = new Set(documents.map((d) => d.resource));
			for (const path of [...marked]) if (!open.has(path)) clear(path);
			for (const document of documents) {
				const { model } = document;
				if (!(model instanceof TextFileModel)) continue;
				$effect(() => {
					const path = document.resource;
					const found = path && locate(path);
					if (!found || !model.loaded) return;
					const { text } = model;
					let stale = false;
					const timer = setTimeout(async () => {
						const items = await problemsOf(text, found.root, found.resource).catch(() => []);
						if (stale) return;
						diagnostics.set(WHOLE, path, []);
						diagnostics.set(OPEN, path, items);
						marked.add(path);
					}, WAIT);
					return () => {
						stale = true;
						clearTimeout(timer);
					};
				});
			}
		});
	});
	const files = app.project.onDidChangeFiles(() => round++);
	return {
		dispose: () => {
			files.dispose();
			stop();
			diagnostics.clearOwner(OPEN);
			diagnostics.clearOwner(WHOLE);
		}
	};
}

/** Checks every file of a pack. Gives how many files and warnings there are. */
export async function checkPack(root: string): Promise<{ files: number; warnings: number }> {
	diagnostics.clearOwner(WHOLE);
	const { files } = await indexOf(root);
	let warnings = 0;
	let count = 0;
	const waiting = [...files].filter(([, r]) => r.kind !== 'structure');
	const work = async () => {
		for (let next = waiting.pop(); next; next = waiting.pop()) {
			const [file, resource] = next;
			const path = join(root, ...file.split('/'));
			const items = await readText(path).then((text) => problemsOf(text, root, resource)).catch(() => []);
			count++;
			warnings += items.length;
			// Open files have their own already.
			if (items.length && !diagnostics.get(path).some((d) => d.source === 'datapack')) diagnostics.set(WHOLE, path, items);
		}
	};
	await Promise.all(Array.from({ length: 8 }, work));
	return { files: count, warnings };
}

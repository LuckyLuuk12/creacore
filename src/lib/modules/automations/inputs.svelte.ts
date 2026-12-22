import { listFiles, statPath } from '#lib/app/native-project.ts';
import { join } from '#lib/core/paths/paths.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import type { Input } from './automation';

const MOST = 5000;

/** The files an open automation works on. They are not part of its file. */
export class Inputs {
	files = $state.raw<Input[]>([]);
	/** More files were given than an automation takes at once. */
	tooMany = $state(false);

	/** Adds files, and all files of folders. */
	async add(paths: readonly string[]): Promise<void> {
		const known = new Set(this.files.map((f) => f.path));
		const found: Input[] = [];
		for (const path of paths) {
			const stat = await statPath(path).catch(() => null);
			if (!stat) continue;
			if (!stat.isDir) {
				if (!known.has(path)) found.push({ path, modified: stat.modified });
				known.add(path);
				continue;
			}
			const inside = (await listFiles(path)).files.map((f) => join(path, ...f.split('/'))).filter((f) => !known.has(f)).slice(0, MOST);
			for (let i = 0; i < inside.length; i += 32) {
				const batch = inside.slice(i, i + 32);
				const stats = await Promise.all(batch.map((f) => statPath(f).catch(() => null)));
				batch.forEach((f, j) => {
					known.add(f);
					if (stats[j]) found.push({ path: f, modified: stats[j]!.modified });
				});
			}
		}
		const all = [...this.files, ...found];
		this.tooMany = all.length > MOST;
		this.files = all.slice(0, MOST);
	}
	remove(path: string): void {
		this.files = this.files.filter((f) => f.path !== path);
	}
}

const all = new WeakMap<EditorDocument, Inputs>();

export function inputsOf(document: EditorDocument): Inputs {
	let inputs = all.get(document);
	if (!inputs) all.set(document, (inputs = new Inputs()));
	return inputs;
}

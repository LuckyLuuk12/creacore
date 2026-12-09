import type { Application } from '#lib/app/application.svelte.ts';
import { listFiles } from '#lib/app/native-project.ts';
import { dirname, isUnder, join } from '#lib/core/paths/paths.ts';

/**
 * Finds the files notes link to. Obsidian links by name (`[[Note]]`,
 * `![[picture.png]]`) wherever the file lies in the vault, so the open
 * folder is the vault: its file list is read once and kept until files
 * change. Without an open folder, links resolve next to the note.
 */

const lists = new Map<string, Promise<string[]>>();
let watching = false;

function filesOf(app: Application, root: string): Promise<string[]> {
	if (!watching) {
		watching = true;
		app.project.onDidChangeFiles(() => lists.clear());
	}
	let list = lists.get(root);
	if (!list) {
		list = listFiles(root, { exclude: ['.git', 'node_modules', '.trash'] })
			.then((r) => r.files)
			.catch(() => []);
		lists.set(root, list);
	}
	return list;
}

const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();

export function vaultRoot(app: Application, notePath: string | undefined): string | undefined {
	const root = app.project.root;
	if (root && notePath && isUnder(notePath, root)) return root;
	return notePath ? dirname(notePath) : root;
}

/**
 * Absolute path of a link target (`Note`, `folder/Note.md`, `pic.png`,
 * `../img/a.png`), or undefined when no file matches. Relative paths are
 * tried next to the note first; then the shortest path in the vault whose
 * end matches wins, as in Obsidian.
 */
export async function resolveLink(app: Application, notePath: string | undefined, target: string): Promise<string | undefined> {
	let name = target.split('#')[0]!.split('|')[0]!.trim();
	if (!name) return notePath;
	try {
		name = decodeURI(name);
	} catch {
		// Keep the text as written.
	}
	const root = vaultRoot(app, notePath);
	if (!root) return undefined;
	const withExt = /\.[A-Za-z0-9]{1,6}$/.test(name) ? [name] : [`${name}.md`, name];
	const files = await filesOf(app, root);
	const byLower = new Map(files.map((f) => [norm(f), f]));

	const toAbs = (rel: string) => join(root, ...rel.split('/'));
	// Next to the note, or from the vault root ("/folder/note").
	if (notePath) {
		const noteDir = dirname(notePath);
		for (const candidate of withExt) {
			const abs = candidate.startsWith('/') ? join(root, ...candidate.slice(1).split('/')) : join(noteDir, ...candidate.split('/'));
			const found = byLower.get(norm(abs).slice(norm(root).length + 1));
			if (found) return toAbs(found);
		}
	}
	for (const candidate of withExt) {
		const wanted = norm(candidate.replace(/^\.?\//, ''));
		const matches = files.filter((f) => {
			const n = norm(f);
			return n === wanted || n.endsWith(`/${wanted}`);
		});
		if (matches.length) {
			matches.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
			return toAbs(matches[0]!);
		}
	}
	return undefined;
}

import { copyPath, deletePaths, git, listDir, listFiles, readText, statPath, writeBytes, writeText } from '#lib/app/native-project.ts';
import { join } from '#lib/core/paths/paths.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { t } from '#lib/i18n/index.ts';
import { MANIFEST, parseManifest, plainManifest, readBundle, type Manifest } from './template';
import type { RepositoryAddress } from './repository';

/** The files of a template, wherever they are. */
export interface TemplateFiles {
	paths: string[];
	/** Undefined for what is not text, or too large to be a file with places to fill in. */
	text(path: string): Promise<string | undefined>;
	copy(path: string, to: string): Promise<void>;
}

const MAX_TEXT = 2 * 1024 * 1024;
export const MAX_FILES = 10_000;
/** What tools make again, and what is private. */
export const LEFT_OUT = ['.git', 'node_modules', '.svelte-kit', '.gradle', '.venv', '__pycache__', '.DS_Store', 'Thumbs.db'];

/** The texts of a template of CreaCore in the chosen language; `scripts/i18n.ts` collects them. */
function translated(m: Manifest): Manifest {
	const say = (text: string | undefined) => (text ? t(text) : text) as string;
	return {
		...m,
		name: say(m.name),
		description: say(m.description),
		category: say(m.category),
		fields: m.fields.map((f) => ({ ...f, label: say(f.label), help: say(f.help), message: say(f.message) }))
	};
}

/** The templates that come with CreaCore. */
export async function builtinTemplates(): Promise<{ id: string; manifest: Manifest; files: TemplateFiles }[]> {
	const found = import.meta.glob<string>('./builtin/*.txt', { query: '?raw', import: 'default' });
	return Promise.all(
		Object.entries(found).map(async ([file, load]) => {
			const texts = readBundle(await load());
			const files: TemplateFiles = {
				paths: [...texts.keys()].filter((p) => p !== MANIFEST),
				text: async (path) => texts.get(path),
				copy: async (path, to) => writeText(to, texts.get(path)!)
			};
			return { id: file.replace(/^.*\/|\.txt$/g, ''), manifest: translated(parseManifest(texts.get(MANIFEST)!)), files };
		})
	);
}

export async function folderFiles(folder: string): Promise<TemplateFiles> {
	const { files, truncated } = await listFiles(folder, { showHidden: true, exclude: LEFT_OUT }, MAX_FILES);
	if (truncated) throw new Error(`This folder has more than ${MAX_FILES.toLocaleString('en')} files, which is too many for a template.`);
	const at = (path: string) => join(folder, ...path.split('/'));
	return {
		paths: files,
		text: async (path) => {
			const entry = await statPath(at(path));
			return !entry || entry.size > MAX_TEXT ? undefined : readText(at(path)).catch(() => undefined);
		},
		copy: async (path, to) => void (await copyPath(at(path), to))
	};
}

/** The form of a folder: from its manifest, or only a name. */
export async function folderManifest(folder: string, name: string, category: string): Promise<Manifest> {
	const file = join(folder, MANIFEST);
	return (await statPath(file).catch(() => null)) ? parseManifest(await readText(file)) : plainManifest(name, category);
}

/** Names of the folders in the folder with own templates. */
export async function ownFolders(folder: string): Promise<{ name: string; path: string }[]> {
	if (!(await statPath(folder).catch(() => null))?.isDir) return [];
	return (await listDir(folder)).filter((e) => e.isDir && !e.name.startsWith('.'));
}

export interface Fetched {
	manifest: Manifest;
	files: TemplateFiles;
	dispose(): void;
}

export async function fetchRepository(address: RepositoryAddress): Promise<Fetched> {
	if (!isTauri()) return fromGitHub(address);
	const folder = await git.download(address.url, address.branch);
	const dispose = () => void deletePaths([folder], true).catch(() => undefined);
	try {
		return { manifest: await folderManifest(folder, address.name, 'Repositories'), files: await folderFiles(folder), dispose };
	} catch (error) {
		dispose();
		throw error;
	}
}

/** In the browser there is no git, but GitHub gives public files one by one. */
async function fromGitHub({ github, branch = 'HEAD', name }: RepositoryAddress): Promise<Fetched> {
	if (!github) throw new Error('The web version can only get public repositories from GitHub.');
	const get = async (url: string) => {
		const answer = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
		if (answer.status === 404) throw new Error('GitHub has no public repository or branch with this name.');
		if (!answer.ok) throw new Error(answer.status === 403 || answer.status === 429 ? 'GitHub wants you to wait a while: it was asked too often.' : `GitHub answered ${answer.status}.`);
		return answer;
	};
	const { tree, truncated } = (await (await get(`https://api.github.com/repos/${github}/git/trees/${encodeURIComponent(branch)}?recursive=1`)).json()) as { truncated: boolean; tree: { path: string; mode: string; type: string; size?: number }[] };
	// Links (120000) are left out.
	const found = tree.filter((f) => f.type === 'blob' && f.mode !== '120000');
	if (truncated || found.length > 1000) throw new Error('This repository is too large for the web version. The desktop app can use it.');
	const sizes = new Map(found.map((f) => [f.path, f.size ?? 0]));
	const bytes = async (path: string) => new Uint8Array(await (await get(`https://raw.githubusercontent.com/${github}/${encodeURI(branch)}/${path.split('/').map(encodeURIComponent).join('/')}`)).arrayBuffer());
	const text = async (path: string) => {
		if (sizes.get(path)! > MAX_TEXT) return undefined;
		try {
			return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await bytes(path));
		} catch (error) {
			if (error instanceof TypeError) return undefined;
			throw error;
		}
	};
	const manifest = sizes.has(MANIFEST) ? parseManifest((await text(MANIFEST)) ?? '') : plainManifest(name, 'Repositories');
	return { manifest, files: { paths: [...sizes.keys()], text, copy: async (path, to) => writeBytes(to, await bytes(path)) }, dispose: () => undefined };
}

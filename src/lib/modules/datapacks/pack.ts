import { listFiles, readText } from '#lib/app/native-project.ts';
import { join } from '#lib/core/paths/paths.ts';

/** What a file in a datapack is, by the folder that it is in. Before 1.21 most of these ended in an s. */
export type Kind = 'function' | 'recipe' | 'loot_table' | 'advancement' | 'predicate' | 'item_modifier' | 'structure' | 'tag';
const FOLDER = /^(?:tags\/(.+?)|(function|recipe|loot_table|advancement|predicate|item_modifier|structure)s?)\/(.+)\.(mcfunction|json|nbt)$/;

export interface Resource {
	kind: Kind;
	/** `ns:name`. */
	id: string;
	/** Of a tag: of what, without s. */
	of?: string;
}

/** Splits the path of a file in a datapack. */
export function locate(path: string): { root: string; resource: Resource } | undefined {
	const full = path.replace(/\\/g, '/');
	for (let at = full.lastIndexOf('/data/'); at > 0; at = full.lastIndexOf('/data/', at - 1)) {
		const resource = resourceOf(full.slice(at + 1));
		if (resource) return { root: path.slice(0, at), resource };
	}
	return undefined;
}
/** From the place in the pack: `data/ns/function/a.mcfunction`. */
export function resourceOf(file: string): Resource | undefined {
	const m = /^(?:[^/]+\/)?data\/([a-z0-9_.-]+)\/(.+)$/.exec(file);
	const found = m && FOLDER.exec(m[2]!);
	if (!found) return undefined;
	const [, tag, kind, name, ext] = found;
	if ((ext === 'mcfunction') !== (kind === 'function') || (ext === 'nbt') !== (kind === 'structure')) return undefined;
	// The folder of a tag can itself have parts: `worldgen/biome`.
	return tag ? { kind: 'tag', id: `${m![1]}:${name}`, of: tag.replace(/s$/, '') } : { kind: kind as Kind, id: `${m![1]}:${name}` };
}

export interface PackIndex {
	files: Map<string, Resource>;
	objectives: string[];
	tags: string[];
	teams: string[];
	bossbars: string[];
	storages: string[];
	/** Kinds of which not all names are known: some are made by a macro, or not all functions were read. */
	unsure?: ('objectives' | 'teams' | 'bossbars')[];
}

/** Names that functions make up, such as objectives. */
export function namesIn(texts: Iterable<string>): Omit<PackIndex, 'files' | 'unsure'> & { unsure: NonNullable<PackIndex['unsure']> } {
	const sets = { objectives: new Set<string>(), tags: new Set<string>(), teams: new Set<string>(), bossbars: new Set<string>(), storages: new Set<string>() };
	const unsure = new Set<'objectives' | 'teams' | 'bossbars'>();
	const find = (set: Set<string>, text: string, test: RegExp) => {
		for (const m of text.matchAll(test)) {
			if (!m[1]!.includes('$(')) set.add(m[1]!);
			else for (const k of ['objectives', 'teams', 'bossbars'] as const) if (set === sets[k]) unsure.add(k);
		}
	};
	for (const text of texts) {
		find(sets.objectives, text, /\bscoreboard objectives add (\S+)/g);
		find(sets.tags, text, /\btag \S+ add (\S+)/g);
		find(sets.tags, text, /[[,]\s*tag\s*=\s*!?([\w.+-]+)/g);
		find(sets.teams, text, /\bteam add (\S+)/g);
		find(sets.bossbars, text, /\bbossbar add (\S+)/g);
		find(sets.storages, text, /\bstorage ([a-z0-9_.-]+:[a-z0-9_./-]+)/g);
	}
	const sorted = (s: Set<string>) => [...s].sort();
	return { objectives: sorted(sets.objectives), tags: sorted(sets.tags), teams: sorted(sets.teams), bossbars: sorted(sets.bossbars), storages: sorted(sets.storages), unsure: [...unsure] };
}

const MOST_READ = 1000;
const indexes = new Map<string, Promise<PackIndex>>();
/** Reads a pack once; `forget` when files changed. */
export function indexOf(root: string): Promise<PackIndex> {
	let index = indexes.get(root);
	if (!index) {
		index = (async () => {
			const { files: list } = await listFiles(root);
			const files = new Map<string, Resource>();
			for (const f of list) {
				const resource = resourceOf(f);
				if (resource) files.set(f, resource);
			}
			const all = [...files].filter(([, r]) => r.kind === 'function');
			const functions = all.slice(0, MOST_READ);
			const texts = await Promise.all(functions.map(([f]) => readText(join(root, ...f.split('/'))).catch(() => '')));
			const names = namesIn(texts);
			return { files, ...names, ...(all.length > MOST_READ && { unsure: ['objectives', 'teams', 'bossbars'] as const satisfies PackIndex['unsure'] }) };
		})();
		indexes.set(root, index);
		index.catch(() => indexes.delete(root));
	}
	return index;
}
const formats = new Map<string, Promise<number>>();
export const forget = (): void => {
	indexes.clear();
	formats.clear();
};

/** Data pack formats per version, oldest first. */
export const DATA_VERSIONS: { label: string; format: number }[] = [
	{ label: '1.13 to 1.14.4', format: 4 },
	{ label: '1.15 to 1.16.1', format: 5 },
	{ label: '1.16.2 to 1.16.5', format: 6 },
	{ label: '1.17', format: 7 },
	{ label: '1.18 to 1.18.1', format: 8 },
	{ label: '1.18.2', format: 9 },
	{ label: '1.19 to 1.19.3', format: 10 },
	{ label: '1.19.4', format: 12 },
	{ label: '1.20 to 1.20.1', format: 15 },
	{ label: '1.20.2', format: 18 },
	{ label: '1.20.3 to 1.20.4', format: 26 },
	{ label: '1.20.5 to 1.20.6', format: 41 },
	{ label: '1.21 to 1.21.1', format: 48 },
	{ label: '1.21.2 to 1.21.3', format: 57 },
	{ label: '1.21.4', format: 61 },
	{ label: '1.21.5', format: 71 },
	{ label: '1.21.6', format: 80 },
	{ label: '1.21.7 to 1.21.8', format: 81 },
	{ label: '1.21.9 to 1.21.10', format: 88 },
	{ label: '1.21.11', format: 94 },
	{ label: '26.1', format: 101 },
	{ label: '26.2', format: 107 },
	{ label: '26.3', format: 121 },
	{ label: '26.4', format: 129 }
];

export const packMeta = (description: string, format: number): object => ({ pack: { description, ...(format >= 82 ? { min_format: format, max_format: format } : { pack_format: format }) } });
/** The newest format that a pack says it is for. */
export function formatIn(meta: unknown): number | undefined {
	const pack = (meta as { pack?: Record<string, unknown> } | undefined)?.pack;
	const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
	const found = [one(pack?.max_format), pack?.pack_format].find((n) => typeof n === 'number');
	return found as number | undefined;
}
/** The folder for a kind in packs of a format: they lost their s in 1.21. */
export const folderOf = (kind: Exclude<Kind, 'tag'>, format: number): string => (format >= 45 ? kind : `${kind}s`);
/** The format that a pack is for; the newest when it does not say. */
export function formatOf(root: string): Promise<number> {
	let format = formats.get(root);
	if (!format) {
		format = readText(join(root, 'pack.mcmeta')).then((text) => formatIn(JSON.parse(text))).catch(() => undefined).then((f) => f ?? DATA_VERSIONS.at(-1)!.format);
		formats.set(root, format);
	}
	return format;
}

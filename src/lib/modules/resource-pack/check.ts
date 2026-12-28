/**
 * Finds what is wrong in a resource pack: files that cannot be read, and
 * models, textures, sounds and fonts that are named but not there. The
 * game's own files are not known here, so a missing file under `minecraft`
 * is counted, not reported: most packs lean on the game for those.
 */
import { t } from '#lib/i18n/index.ts';
import { readMeta } from './formats';

export interface Issue {
	level: 'error' | 'warning' | 'info';
	/** Relative to the pack, with "/". */
	path: string;
	message: string;
}

export interface PackSource {
	/** All files, relative to the pack. */
	files: string[];
	text(path: string): Promise<string>;
	/** The first bytes of a file. */
	head(path: string, length: number): Promise<Uint8Array>;
}

export interface Report {
	issues: Issue[];
	/** Files the pack uses from the game itself. */
	fromGame: number;
	namespaces: string[];
	counts: { textures: number; models: number; sounds: number; languages: number };
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** "ns:path" or "path" (then `minecraft`). */
export function parseId(id: string): { ns: string; path: string } {
	const at = id.indexOf(':');
	return at < 0 ? { ns: 'minecraft', path: id } : { ns: id.slice(0, at) || 'minecraft', path: id.slice(at + 1) };
}

/** Runs `work` for each item, some at a time. */
async function each<T>(items: readonly T[], work: (item: T) => Promise<void>, atOnce = 16): Promise<void> {
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(atOnce, items.length) }, async () => {
			while (next < items.length) await work(items[next++]!);
		})
	);
}

export async function checkPack(source: PackSource): Promise<Report> {
	const issues: Issue[] = [];
	const files = new Set(source.files);
	const lower = new Map(source.files.map((f) => [f.toLowerCase(), f]));
	const used = new Set<string>();
	const game = new Set<string>();
	const add = (level: Issue['level'], path: string, message: string) => void issues.push({ level, path, message });

	/** A file named in `by`: there, the game's, or missing. */
	const need = (by: string, id: string, what: string, folder: string, ext: string) => {
		const { ns, path } = parseId(id);
		const file = `assets/${ns}/${folder}${path}${ext}`;
		used.add(file);
		if (files.has(file)) return;
		const near = lower.get(file.toLowerCase());
		if (near) add('error', by, `The ${what} "${id}" is there as "${near.split('/').at(-1)}". Upper and lower case must be the same`);
		else if (ns === 'minecraft') game.add(file);
		else add('error', by, `The ${what} "${id}" is missing: ${file}`);
	};
	const model = (by: string, id: unknown) => {
		if (typeof id === 'string' && !parseId(id).path.startsWith('builtin/')) need(by, id, 'model', 'models/', '.json');
	};

	// ---- pack.mcmeta and names ----
	if (!files.has('pack.mcmeta')) add('error', 'pack.mcmeta', 'The pack has no pack.mcmeta, so the game does not see it');
	if (!files.has('pack.png')) add('info', 'pack.mcmeta', 'There is no pack.png: the game shows a plain picture in the list');
	for (const file of files) {
		if (!file.startsWith('assets/')) continue;
		if (/[^a-z0-9/._-]/.test(file)) add('error', file, 'The game only reads names with a to z, 0 to 9, "_", "-" and "."');
		if (file.endsWith('.png.mcmeta') && !files.has(file.slice(0, -7))) add('warning', file, 'There is no texture for these settings');
		if (/^assets\/[^/]+\/sounds\/.*\.(wav|mp3|flac|m4a)$/.test(file)) add('error', file, 'The game only plays .ogg sounds');
	}

	// ---- json ----
	const languages = new Map<string, Map<string, Json>>();
	const events = new Map<string, Json>();
	const json = source.files.filter((f) => f === 'pack.mcmeta' || (f.startsWith('assets/') && /\.(json|mcmeta)$/.test(f)));
	await each(json, async (file) => {
		let data: unknown;
		try {
			data = JSON.parse((await source.text(file)).replace(/^\uFEFF/, ''));
		} catch (error) {
			add('error', file, `Cannot be read: ${error instanceof Error ? error.message : 'broken JSON'}`);
			return;
		}
		if (file === 'pack.mcmeta') {
			if (!readMeta(data)) add('error', file, 'The pack format is missing');
			return;
		}
		if (!isObject(data)) return;
		const [, ns = '', kind = '', ...rest] = file.split('/');
		if (kind === 'models') checkModel(file, data);
		else if (kind === 'blockstates') checkBlockstate(file, data);
		else if (kind === 'items') checkItem(file, data);
		else if (kind === 'font') checkFont(file, data);
		else if (kind === 'lang') {
			if (!languages.has(ns)) languages.set(ns, new Map());
			languages.get(ns)!.set(rest.join('/').replace(/\.json$/, ''), data);
		} else if (kind === 'sounds.json') events.set(ns, data);
	});

	function checkModel(file: string, data: Json) {
		if (data.parent !== undefined) model(file, data.parent);
		if (isObject(data.textures))
			for (const value of Object.values(data.textures)) {
				const id = isObject(value) ? value.sprite : value;
				if (typeof id === 'string' && !id.startsWith('#')) need(file, id, 'texture', 'textures/', '.png');
			}
		if (Array.isArray(data.overrides)) for (const o of data.overrides) if (isObject(o)) model(file, o.model);
	}

	function checkBlockstate(file: string, data: Json) {
		const apply = (value: unknown) => {
			for (const v of Array.isArray(value) ? value : [value]) if (isObject(v)) model(file, v.model);
		};
		if (isObject(data.variants)) Object.values(data.variants).forEach(apply);
		if (Array.isArray(data.multipart)) for (const part of data.multipart) if (isObject(part)) apply(part.apply);
		if (!data.variants && !data.multipart) add('error', file, 'A block state needs "variants" or "multipart"');
	}

	function checkItem(file: string, value: unknown) {
		if (Array.isArray(value)) value.forEach((v) => checkItem(file, v));
		else if (isObject(value))
			for (const [key, v] of Object.entries(value)) {
				if ((key === 'model' || key === 'base') && typeof v === 'string') model(file, v);
				else checkItem(file, v);
			}
	}

	function checkFont(file: string, data: Json) {
		if (!Array.isArray(data.providers)) return;
		for (const p of data.providers) {
			if (!isObject(p)) continue;
			const type = String(p.type ?? '').replace(/^minecraft:/, '');
			if (type === 'bitmap' && typeof p.file === 'string') need(file, p.file, 'texture', 'textures/', '');
			if (type === 'ttf' && typeof p.file === 'string') need(file, p.file, 'font', 'font/', '');
			if (type === 'reference' && typeof p.id === 'string') need(file, p.id, 'font', 'font/', '.json');
		}
	}

	// ---- sounds ----
	for (const [ns, data] of events) {
		const file = `assets/${ns}/sounds.json`;
		for (const [name, event] of Object.entries(data)) {
			if (!isObject(event) || !Array.isArray(event.sounds)) continue;
			for (const s of event.sounds) {
				const id = isObject(s) ? s.name : s;
				if (typeof id !== 'string') add('error', file, t(`"${name}" has a sound without a name`));
				else if (isObject(s) && s.type === 'event') {
					const to = parseId(id);
					if (to.ns !== 'minecraft' && !(to.path in (events.get(to.ns) ?? {}))) add('error', file, t(`"${name}" plays the event "${id}", which does not exist`));
				} else need(file, id, 'sound', 'sounds/', '.ogg');
			}
		}
	}

	// ---- languages ----
	for (const [ns, all] of languages) {
		const base = all.get('en_us');
		if (!base) continue;
		for (const [name, texts] of all) {
			if (name === 'en_us') continue;
			const file = `assets/${ns}/lang/${name}.json`;
			const missing = Object.keys(base).filter((k) => !(k in texts));
			if (missing.length) add('info', file, `${missing.length} of ${Object.keys(base).length} texts are not translated`);
			for (const [key, text] of Object.entries(texts)) {
				const from = base[key];
				if (typeof from === 'string' && typeof text === 'string' && placeholders(from) !== placeholders(text)) add('warning', file, t(`"${key}" has other placeholders (%s) than the English text`));
			}
		}
	}

	// ---- textures ----
	const textures = source.files.filter((f) => /^assets\/[^/]+\/textures\/.+\.png$/.test(f));
	await each(textures, async (file) => {
		const bytes = await source.head(file, 24).catch(() => undefined);
		if (!bytes) return;
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		if (bytes.length < 24 || view.getUint32(0) !== 0x89504e47) return add('error', file, 'This is not a PNG picture, whatever its name says');
		const [width, height] = [view.getUint32(16), view.getUint32(20)];
		if (/\/textures\/(block|item)s?\//.test(file) && height > width && height % width === 0 && !files.has(`${file}.mcmeta`)) add('warning', file, `At ${width} × ${height} this looks animated, but it has no .mcmeta file, so the game shows it as broken`);
	});
	// Only in the pack's own namespaces: the game itself uses the others.
	for (const file of textures) {
		const ns = file.split('/')[1]!;
		if (ns !== 'minecraft' && /\/textures\/(block|item)\//.test(file) && !used.has(file) && !/_(n|s|e)\.png$/.test(file)) add('info', file, 'No model uses this texture');
	}

	const order = { error: 0, warning: 1, info: 2 };
	issues.sort((a, b) => order[a.level] - order[b.level] || a.path.localeCompare(b.path));
	const count = (pattern: RegExp) => source.files.filter((f) => pattern.test(f)).length;
	return {
		issues,
		fromGame: game.size,
		namespaces: [...new Set(source.files.flatMap((f) => /^assets\/([^/]+)\//.exec(f)?.[1] ?? []))].sort(),
		counts: { textures: textures.length, models: count(/^assets\/[^/]+\/models\/.*\.json$/), sounds: count(/^assets\/[^/]+\/sounds\/.*\.ogg$/), languages: count(/^assets\/[^/]+\/lang\/.*\.json$/) }
	};
}

/** The placeholders of a text, in an order that does not matter when they are numbered. */
export function placeholders(text: string): string {
	return (text.replace(/%%/g, '').match(/%(\d+\$)?[sdf]/g) ?? []).sort().join(' ');
}

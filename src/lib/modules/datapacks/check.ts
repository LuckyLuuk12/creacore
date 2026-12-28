import { t } from '#lib/i18n/index.ts';
import { commandNames, placesOf, wordsIn, type Expected } from './commands';
import { gameIds, type IdKind } from './ids';
import type { Kind, PackIndex, Resource } from './pack';

/** Names in a datapack that nothing has. Names of mods and other packs are left alone: those cannot be known. */
export interface Problem {
	from: number;
	to: number;
	message: string;
}
export interface Known {
	pack: PackIndex;
	ids: Record<IdKind, Set<string>>;
	format: number;
}
let sets: Known['ids'] | undefined;
export async function known(pack: PackIndex, format: number): Promise<Known> {
	const lists = await gameIds();
	sets ??= Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, new Set(v)])) as Known['ids'];
	return { pack, format, ids: sets };
}

interface Names {
	spaces: Set<string>;
	/** By kind, and of tags by `tag of what`. */
	byKind: Map<string, Set<string>>;
}
const lookups = new WeakMap<PackIndex['files'], Names>();
function namesOf({ files }: PackIndex): Names {
	let names = lookups.get(files);
	if (!names) {
		names = { spaces: new Set(), byKind: new Map() };
		for (const r of files.values()) {
			names.spaces.add(r.id.split(':')[0]!);
			const key = r.kind === 'tag' ? `tag ${r.of}` : r.kind;
			if (!names.byKind.has(key)) names.byKind.set(key, new Set());
			names.byKind.get(key)!.add(r.id);
		}
		lookups.set(files, names);
	}
	return names;
}
const NO_NAMES = new Set<string>();

/** Names that the game had, and until which pack format. */
const FORMER: Partial<Record<IdKind, Record<string, [until: number, now: string]>>> = {
	item: { grass: [25, 'short_grass'], scute: [40, 'turtle_scute'], chain: [87, 'iron_chain'], grass_path: [6, 'dirt_path'] },
	block: { grass: [25, 'short_grass'], chain: [87, 'iron_chain'], grass_path: [6, 'dirt_path'] },
	entity: { zombie_pigman: [5, 'zombified_piglin'] },
	enchantment: { sweeping: [40, 'sweeping_edge'] }
};
const GAME_WORDS: Record<IdKind, string> = { item: 'item', block: 'block', entity: 'entity', effect: 'effect', enchantment: 'enchantment', biome: 'biome', itemTag: 'item tag' };
const PACK_WORDS: Record<Kind, string> = { function: 'function', recipe: 'recipe', loot_table: 'loot table', advancement: 'advancement', predicate: 'predicate', item_modifier: 'item modifier', structure: 'structure', tag: 'tag' };
/** Commands that functions seldom have, so that they are not suggested. */
const MORE_COMMANDS = 'ban ban-ip banlist debug deop dialog fetchprofile help jfr kick op pardon pardon-ip perf publish save-all save-off save-on setidletimeout stop stopwatch swing test transfer version warden_spawn_tracker waypoint whitelist'.split(' ');

/** How many letters differ; more than `most` counts as not alike. */
function distance(a: string, b: string, most: number): number {
	if (Math.abs(a.length - b.length) > most) return most + 1;
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
		if (Math.min(...next) > most) return most + 1;
		row = next;
	}
	return row[b.length]!;
}
export function nearest(name: string, names: Iterable<string>): string | undefined {
	let best: string | undefined;
	let least = Math.max(1, Math.floor(name.length / 4)) + 1;
	for (const n of names) {
		const d = distance(name, n, least - 1);
		if (d < least) [best, least] = [n, d];
	}
	return best;
}
const maybe = (name: string | undefined) => (name ? t(` Did you mean ${name}?`) : '');

const NAME = /^#?([a-z0-9_.-]+:)?[a-z0-9_./-]+$/;
/** What is wrong with the name of a thing of the game, or of a tag of those. */
function gameName(k: Known, kind: Exclude<IdKind, 'itemTag'>, written: string): string | undefined {
	if (!NAME.test(written)) return undefined;
	if (written.startsWith('#')) return tagName(k, kind, written.slice(1));
	const [name, space] = written.split(':').reverse() as [string, string | undefined];
	if ((space && space !== 'minecraft') || k.ids[kind].has(name)) return undefined;
	const former = FORMER[kind]?.[name];
	if (former) return k.format <= former[0] ? undefined : t(`${name} is called ${former[1]} in the version this pack is for.`);
	return `There is no ${GAME_WORDS[kind]} ${name}.${maybe(nearest(name, k.ids[kind]))}`;
}
const TAG_OF: Record<string, string> = { entity: 'entity_type', biome: 'worldgen/biome' };
function tagName(k: Known, of: string, written: string): string | undefined {
	const id = written.includes(':') ? written : `minecraft:${written}`;
	const folder = TAG_OF[of] ?? of;
	const { spaces, byKind } = namesOf(k.pack);
	const tags = byKind.get(`tag ${folder}`) ?? NO_NAMES;
	if (tags.has(id)) return undefined;
	const [space, name] = id.split(':') as [string, string];
	if (space === 'minecraft') return of === 'item' && !k.ids.itemTag.has(name) ? `There is no item tag #${name}.${maybe(nearest(name, k.ids.itemTag))}` : undefined;
	return spaces.has(space) ? `This pack has no ${of} tag #${id}.${maybe(nearest(id, tags))}` : undefined;
}
/** Of these the game itself has none, or none that can be used. */
const NONE_IN_GAME: Kind[] = ['function', 'predicate', 'item_modifier'];
function packName(k: Known, kind: Exclude<Kind, 'tag'>, written: string): string | undefined {
	if (!NAME.test(written)) return undefined;
	if (written.startsWith('#')) return tagName(k, kind, written.slice(1));
	const id = written.includes(':') ? written : `minecraft:${written}`;
	const { spaces, byKind } = namesOf(k.pack);
	const all = byKind.get(kind) ?? NO_NAMES;
	if (all.has(id)) return undefined;
	const space = id.split(':')[0]!;
	if (space === 'minecraft' ? !NONE_IN_GAME.includes(kind) : !spaces.has(space)) return undefined;
	return `This pack has no ${PACK_WORDS[kind]} ${id}.${maybe(nearest(id, all))}`;
}
const MADE = { objective: ['objectives', 'objective'], team: ['teams', 'team'], bossbar: ['bossbars', 'boss bar'] } as const;
function madeName(k: Known, kind: keyof typeof MADE, written: string): string | undefined {
	const [list, word] = MADE[kind];
	const names = k.pack[list];
	const bare = (n: string) => n.replace(/^minecraft:/, '');
	// A pack that makes none gets them from elsewhere.
	if (!names.length || k.pack.unsure?.includes(list) || names.some((n) => bare(n) === bare(written)) || !/^[\w.:+-]+$/.test(written)) return undefined;
	return `No function of this pack makes the ${word} ${written}.${maybe(nearest(written, names))}`;
}

const GAME = ['item', 'block', 'entity', 'effect', 'enchantment', 'biome'] as const;
const PACK = ['function', 'advancement', 'recipe', 'loot_table', 'predicate', 'item_modifier'] as const;
const has = <T extends string>(list: readonly T[], v: string): v is T => (list as readonly string[]).includes(v);

type Found = { message: string; from: number; to: number };
function wordProblem(k: Known, expected: Expected, word: string): Found[] {
	const whole = (message: string | undefined, to = word.length): Found[] => (message ? [{ message, from: 0, to }] : []);
	if ('words' in expected || word.includes('$(')) return [];
	const { kind } = expected;
	if (kind === 'command') {
		const name = word.replace(/^\//, '');
		const names = commandNames();
		if (names.includes(name) || MORE_COMMANDS.includes(name) || !/^[a-z][a-z_-]*$/.test(name)) return [];
		return whole(`There is no command ${name}.${maybe(nearest(name, names))}`);
	}
	if (kind === 'target' || kind === 'score_holder') return /^@[a-z]\[/.test(word) ? selector(k, word) : [];
	if (kind === 'objective' || kind === 'team' || kind === 'bossbar') return whole(madeName(k, kind, word));
	const name = /^[^[{]*/.exec(word)![0];
	if (!name) return [];
	// The tool of `loot … mine`, and any item.
	if (kind === 'item' && /^(mainhand|offhand|\*)$/.test(name)) return [];
	if (has(GAME, kind)) return whole(gameName(k, kind, name), name.length);
	return has(PACK, kind) ? whole(packName(k, kind, name), name.length) : [];
}
function selector(k: Known, word: string): Found[] {
	const out: Found[] = [];
	for (const m of word.matchAll(/([[,]\s*(type|predicate|team)\s*=\s*!?)([^,\]\s"{}]+)/g)) {
		const [, lead, filter, name] = m as unknown as [string, string, string, string];
		const message = filter === 'type' ? gameName(k, 'entity', name) : filter === 'team' ? madeName(k, 'team', name) : packName(k, 'predicate', name);
		const from = m.index + lead.length;
		if (message) out.push({ message, from, to: from + name.length });
	}
	return out;
}

export function checkFunction(text: string, k: Known): Problem[] {
	const out: Problem[] = [];
	// A line that ends in a backslash goes on on the next; as long as it was, so that the places stay right.
	const joined = text.replace(/(\s)\\[ \t]*(\r\n|\r|\n)/g, (m, space: string) => space + ' '.repeat(m.length - 1));
	let at = 0;
	for (const line of joined.split(/(?<=\n)|(?<=\r)(?!\n)/)) {
		const from = at;
		at += line.length;
		const start = /^\s*\$?/.exec(line)![0].length;
		const command = line.slice(start).replace(/[\r\n]+$/, '');
		if (!command || command.startsWith('#') || /\\\s*$/.test(command)) continue;
		const words = wordsIn(command);
		const places = placesOf(words.map((w, i) => (i ? w.text : w.text.replace(/^\//, ''))));
		words.forEach((w, i) => {
			// Right in one way is right.
			const problems = places[i]!.map((e) => wordProblem(k, e, w.text));
			if (!problems.length || problems.some((p) => !p.length)) return;
			for (const p of problems[0]!) out.push({ message: p.message, from: from + start + w.from + p.from, to: from + start + w.from + p.to });
		});
	}
	return out;
}

/** A text in a JSON file, with the way to it. */
interface Leaf {
	path: (string | number)[];
	value: string;
	from: number;
	to: number;
	/** The other simple values of the object that it is in. */
	beside: Record<string, unknown>;
}
async function leavesOf(text: string): Promise<Leaf[]> {
	const { jsonLanguage } = await import('@codemirror/lang-json');
	const out: Leaf[] = [];
	type Node = ReturnType<typeof jsonLanguage.parser.parse>['topNode'];
	const read = (node: Node): unknown => {
		try {
			return JSON.parse(text.slice(node.from, node.to));
		} catch {
			return undefined;
		}
	};
	const walk = (node: Node, path: Leaf['path'], beside: Leaf['beside']): void => {
		if (node.name === 'String') {
			const value = read(node);
			if (typeof value === 'string') out.push({ path, value, from: node.from + 1, to: node.to - 1, beside });
		} else if (node.name === 'Array') {
			let i = 0;
			for (let c = node.firstChild; c; c = c.nextSibling) if (!/^[[\],⚠]$/.test(c.name)) walk(c, [...path, i++], {});
		} else if (node.name === 'Object') {
			const own: Leaf['beside'] = {};
			const inside: [string, Node][] = [];
			for (let c = node.firstChild; c; c = c.nextSibling) {
				const name = c.name === 'Property' ? c.getChild('PropertyName') : null;
				const value = name && c.lastChild;
				if (!name || !value || value.from === name.from) continue;
				const key = String(read(name));
				inside.push([key, value]);
				if (!/^(Object|Array)$/.test(value.name)) own[key] = read(value);
			}
			for (const [key, value] of inside) walk(value, [...path, key], own);
		}
	};
	const top = jsonLanguage.parser.parse(text).topNode.firstChild;
	if (top) walk(top, [], {});
	return out;
}

const plain = (v: unknown) => String(v ?? '').replace(/^minecraft:/, '');
/** What a text in a file stands for, when that is a name. */
function jsonProblem(k: Known, resource: Resource, { path, value, beside }: Leaf): string | undefined {
	const keys = path.filter((p): p is string => typeof p === 'string');
	const key = keys.at(-1);
	const game = (kind: (typeof GAME)[number]) => gameName(k, kind, value);
	if (keys.includes('components') || beside.required === false) return undefined;
	if (resource.kind === 'tag') {
		if (keys[0] !== 'values') return undefined;
		const of = resource.of === 'entity_type' ? 'entity' : resource.of === 'worldgen/biome' ? 'biome' : (resource.of ?? '');
		return has(GAME, of) ? game(of) : of === 'function' ? packName(k, 'function', value) : undefined;
	}
	if (resource.kind === 'recipe') {
		if (!/^(key|ingredients?|base|addition|template|result|material|input)$/.test(keys[0] ?? '') || value === '') return undefined;
		if (key === 'tag') return tagName(k, 'item', value);
		return key === 'item' || key === 'id' || keys.length === 1 || (keys.length === 2 && keys[0] === 'key') ? game('item') : undefined;
	}
	if (resource.kind === 'structure' || resource.kind === 'function') return undefined;
	const type = plain(beside.type);
	if (key === 'name' || key === 'value') {
		if (type === 'item' && key === 'name') return game('item');
		if (type === 'tag' && key === 'name') return tagName(k, 'item', value);
		if (type === 'loot_table') return packName(k, 'loot_table', value);
		if (key === 'name' && (plain(beside.condition) === 'reference' || (type === 'reference' && keys.at(-2)?.startsWith('condition')))) return packName(k, 'predicate', value);
		if (key === 'name' && plain(beside.function) === 'reference') return packName(k, 'item_modifier', value);
	}
	if (resource.kind === 'advancement') {
		if (keys.length === 1 && key === 'parent') return packName(k, 'advancement', value);
		if (keys[0] === 'display') return keys[1] === 'icon' && (key === 'item' || key === 'id') ? game('item') : undefined;
		if (keys[0] === 'rewards') return key === 'function' ? packName(k, 'function', value) : key === 'loot' ? packName(k, 'loot_table', value) : key === 'recipes' ? packName(k, 'recipe', value) : undefined;
		if (keys[0] !== 'criteria') return undefined;
		if (/^(recipe|recipes|recipe_id)$/.test(key ?? '')) return packName(k, 'recipe', value);
		if (/^loot_tables?$/.test(key ?? '')) return packName(k, 'loot_table', value);
		if (key === 'block') return game('block');
	}
	if (key === 'minecraft:entity_type' || (key === 'type' && keys.at(-2) === 'predicate')) return game('entity');
	if (key === 'items' || (key === 'item' && keys.includes('items'))) return game('item');
	return key === 'blocks' ? game('block') : undefined;
}

export async function checkJson(text: string, resource: Resource, k: Known): Promise<Problem[]> {
	return (await leavesOf(text)).flatMap((leaf) => {
		const message = NAME.test(leaf.value) ? jsonProblem(k, resource, leaf) : undefined;
		return message ? [{ message, from: leaf.from, to: leaf.to }] : [];
	});
}
export const checkFile = (text: string, resource: Resource, k: Known): Promise<Problem[]> => (resource.kind === 'function' ? Promise.resolve(checkFunction(text, k)) : checkJson(text, resource, k));

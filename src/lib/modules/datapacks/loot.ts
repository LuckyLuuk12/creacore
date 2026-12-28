import { t } from '#lib/i18n/index.ts';
import { withSpace } from './ids';
import type { Json } from './recipe';

/**
 * Loot tables. Until 26.2 what is done with an item stood in `functions`, each
 * with a `function`, and what has to hold in `conditions`, each with a
 * `condition`; since then in `modifier` and `condition`, with a `type`.
 */
export const isNew = (json: unknown, format: number): boolean => {
	let found: boolean | undefined;
	const walk = (v: unknown): void => {
		if (found !== undefined || !v || typeof v !== 'object') return;
		if (Array.isArray(v)) return v.forEach(walk);
		const o = v as Json;
		if ('functions' in o || 'conditions' in o || 'function' in o) found = false;
		else if ('modifier' in o) found = true;
		else Object.values(o).forEach(walk);
	};
	walk(json);
	return found ?? format >= 121;
};

export interface Range {
	min: number;
	max: number;
}
/** A number, or one between two; undefined for the other ways to give a number. */
export function readRange(value: unknown, otherwise = 1): Range | undefined {
	if (value === undefined) return { min: otherwise, max: otherwise };
	if (typeof value === 'number') return { min: value, max: value };
	const v = value as Json;
	const type = String(v?.type ?? 'uniform').replace('minecraft:', '');
	if (type === 'constant' && typeof v.value === 'number') return { min: v.value, max: v.value };
	return type === 'uniform' && typeof v?.min === 'number' && typeof v.max === 'number' ? { min: v.min, max: v.max } : undefined;
}
export const writeRange = ({ min, max }: Range): unknown => (min === max ? min : { type: 'minecraft:uniform', min: Math.min(min, max), max: Math.max(min, max) });

const list = (v: unknown): Json[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map((x) => (typeof x === 'string' ? { type: x } : (x as Json)));
const short = (v: unknown) => String(v ?? '').replace(/^minecraft:/, '');
const functionsOf = (o: Json): Json[] => list(o.modifier ?? o.functions);
const conditionsOf = (o: Json): Json[] => list(o.condition ?? o.conditions);
const nameOfFunction = (f: Json): string => short(f.function ?? f.type);
const nameOfCondition = (c: Json): string => short(c.condition ?? c.type);

export const entryType = (entry: Json): string => short(entry.type);
/** What an entry gives: the name of an item, tag or other table. */
export const entryName = (entry: Json): string => {
	const name = entryType(entry) === 'loot_table' ? (entry.value ?? entry.name) : entry.name;
	return typeof name === 'string' ? (entryType(entry) === 'tag' ? `#${name.replace(/^#/, '')}` : name) : '';
};
export const childrenOf = (entry: Json): Json[] => (Array.isArray(entry.children) ? (entry.children as Json[]) : []);
export const weightOf = (entry: Json): number => (typeof entry.weight === 'number' ? entry.weight : 1);

/** Gives an entry another item (`minecraft:a`), tag (`#minecraft:b`), table (`table:c`) or nothing (``). */
export function renameEntry(entry: Json, id: string, format: number): Json {
	const { type: _t, name: _n, value: _v, expand, children: _c, ...rest } = entry;
	if (!id) return { type: 'minecraft:empty', ...rest };
	if (id.startsWith('table:')) return { type: 'minecraft:loot_table', [format >= 41 ? 'value' : 'name']: id.slice(6), ...rest };
	if (id.startsWith('#')) return { type: 'minecraft:tag', name: withSpace(id).slice(1), expand: expand ?? true, ...rest };
	return { type: 'minecraft:item', name: withSpace(id), ...rest };
}

const isCount = (f: Json) => nameOfFunction(f) === 'set_count' && !f.add && f.conditions === undefined && f.condition === undefined;
export function countOf(entry: Json): Range | undefined {
	const f = functionsOf(entry).find((f) => nameOfFunction(f) === 'set_count');
	return f ? (isCount(f) ? readRange(f.count) : undefined) : { min: 1, max: 1 };
}
export function withCount(entry: Json, count: Range, fresh: boolean): Json {
	const all = functionsOf(entry);
	const at = all.findIndex(isCount);
	const plain = count.min === 1 && count.max === 1;
	const next = [...all];
	if (at >= 0) {
		if (plain) next.splice(at, 1);
		else next[at] = { ...next[at], count: writeRange(count) };
	} else if (!plain) next.unshift({ [fresh ? 'type' : 'function']: 'minecraft:set_count', count: writeRange(count) });
	const { functions: _f, modifier: _m, ...rest } = entry;
	if (!next.length) return rest;
	return fresh ? { ...rest, modifier: next.length === 1 ? next[0] : next } : { ...rest, functions: next };
}

const words = (name: string) => name.replace(/_/g, ' ');
/** What else an entry or pool does, in words. */
export function extrasOf(o: Json): string[] {
	const functions = functionsOf(o).filter((f) => !isCount(f) || readRange(f.count) === undefined);
	return [
		...conditionsOf(o).map((c) => {
			const name = nameOfCondition(c);
			if (name === 'random_chance' && typeof c.chance === 'number') return t(`${round(c.chance * 100)}% chance`);
			return `if ${words(name)}`;
		}),
		...functions.map((f) => {
			const name = nameOfFunction(f);
			if (name === 'enchanted_count_increase' || name === 'looting_enchant') return 'more with looting';
			return words(name);
		})
	];
}
export const round = (n: number): number => (n >= 10 ? Math.round(n * 10) / 10 : Number(n.toPrecision(2)));

export const poolsOf = (json: Json): Json[] => (Array.isArray(json.pools) ? (json.pools as Json[]) : []);
export const entriesOf = (pool: Json): Json[] => (Array.isArray(pool.entries) ? (pool.entries as Json[]) : []);
/** Chance of each entry in one roll, as a part of 1. */
export function chancesOf(pool: Json): number[] {
	const weights = entriesOf(pool).map((e) => Math.max(0, weightOf(e)));
	const sum = weights.reduce((a, b) => a + b, 0);
	return weights.map((w) => (sum ? w / sum : 0));
}

/** One time opening the chest: which items, and how many. Conditions other than chance are taken to hold. */
export function roll(json: Json, random: () => number = Math.random): { name: string; count: number }[] {
	const out = new Map<string, number>();
	const between = ({ min, max }: Range) => Math.floor(min + random() * (max - min + 1));
	const holds = (o: Json) => conditionsOf(o).every((c) => nameOfCondition(c) !== 'random_chance' || random() < (typeof c.chance === 'number' ? c.chance : 1));
	const give = (entry: Json, depth = 0): boolean => {
		if (!holds(entry)) return false;
		const type = entryType(entry);
		if (type === 'alternatives') return depth < 20 && childrenOf(entry).some((c) => give(c, depth + 1));
		if (type === 'group') return depth < 20 && childrenOf(entry).map((c) => give(c, depth + 1)).some(Boolean);
		if (type === 'sequence') return depth < 20 && childrenOf(entry).every((c) => give(c, depth + 1));
		const name = entryName(entry);
		if (type === 'empty' || !name) return true;
		const count = between(countOf(entry) ?? { min: 1, max: 1 });
		if (count > 0) out.set(name, (out.get(name) ?? 0) + count);
		return true;
	};
	for (const pool of poolsOf(json)) {
		if (!holds(pool)) continue;
		const rolls = Math.min(1000, between(readRange(pool.rolls) ?? { min: 1, max: 1 }));
		const chances = chancesOf(pool);
		for (let n = 0; n < rolls; n++) {
			let r = random();
			const at = chances.findIndex((c) => (r -= c) < 0);
			if (at >= 0) give(entriesOf(pool)[at]!);
		}
	}
	return [...out].map(([name, count]) => ({ name, count }));
}

export const newTable = (type: string): Json => ({ type: `minecraft:${type}`, pools: [{ rolls: 1, entries: [] }] });

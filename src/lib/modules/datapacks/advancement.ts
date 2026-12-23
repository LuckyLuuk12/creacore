import type { Json } from './recipe';
import { withSpace } from './ids';

/** Advancements: how they look, what earns them, and what they give. How a condition is written differs a lot between versions. */
export type ThingKind = 'item' | 'block' | 'entity' | 'recipe' | 'dimension' | 'loot_table';
export interface Trigger {
	label: string;
	/** What it can be about, and in which part of `conditions` that stands. */
	thing?: ThingKind;
	at?: string;
}
export const TRIGGERS: Record<string, Trigger> = {
	inventory_changed: { label: 'Has an item', thing: 'item', at: 'items' },
	consume_item: { label: 'Eats, drinks or uses up', thing: 'item', at: 'item' },
	recipe_crafted: { label: 'Crafts a recipe', thing: 'recipe', at: 'recipe_id' },
	recipe_unlocked: { label: 'Learns a recipe', thing: 'recipe', at: 'recipe' },
	placed_block: { label: 'Places a block', thing: 'block', at: 'location' },
	enter_block: { label: 'Stands in a block', thing: 'block', at: 'block' },
	slide_down_block: { label: 'Slides down a block', thing: 'block', at: 'block' },
	player_killed_entity: { label: 'Kills', thing: 'entity', at: 'entity' },
	entity_killed_player: { label: 'Is killed by', thing: 'entity', at: 'entity' },
	tame_animal: { label: 'Tames', thing: 'entity', at: 'entity' },
	bred_animals: { label: 'Breeds', thing: 'entity', at: 'child' },
	summoned_entity: { label: 'Builds or summons', thing: 'entity', at: 'entity' },
	changed_dimension: { label: 'Goes to a dimension', thing: 'dimension', at: 'to' },
	player_generates_container_loot: { label: 'Opens a new chest', thing: 'loot_table', at: 'loot_table' },
	slept_in_bed: { label: 'Sleeps in a bed' },
	used_totem: { label: 'Is saved by a totem' },
	hero_of_the_village: { label: 'Wins a raid' },
	started_riding: { label: 'Starts to ride' },
	tick: { label: 'Right away' },
	impossible: { label: 'Only by a command' }
};
export const shortName = (v: unknown): string => String(v ?? '').replace(/^minecraft:/, '');
export const triggerLabel = (trigger: string): string => TRIGGERS[trigger]?.label ?? trigger.replace(/^[^:]*:/, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const object = (v: unknown): Json | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined);
/** The only entry of an object, when it has no more than the given names. */
const only = (o: Json | undefined, ...names: string[]): boolean => !!o && Object.keys(o).every((k) => names.includes(k));
const one = (v: unknown): string | undefined => (typeof v === 'string' ? v : Array.isArray(v) && v.length === 1 && typeof v[0] === 'string' ? v[0] : undefined);

/** What a criterion is about: its name, `any`, or undefined when there is more to it than this can show. */
export function thingOf(criterion: Json): string | 'any' | undefined {
	const trigger = TRIGGERS[shortName(criterion.trigger)];
	const conditions = object(criterion.conditions);
	if (!conditions || !Object.keys(conditions).length) return 'any';
	if (!trigger?.thing || Object.keys(conditions).length > 1) return undefined;
	const [key, value] = Object.entries(conditions)[0]!;
	const full = (v: string | undefined) => (v ? withSpace(v) : undefined);
	switch (trigger.thing) {
		case 'item': {
			const predicate = object(trigger.at === 'items' ? (Array.isArray(value) && value.length === 1 ? value[0] : undefined) : value);
			if (key !== trigger.at || !only(predicate, 'items', 'item', 'tag') || Object.keys(predicate!).length !== 1) return undefined;
			return typeof predicate!.tag === 'string' ? full(`#${predicate!.tag}`) : full(one(predicate!.items ?? predicate!.item));
		}
		case 'entity': {
			if (key !== trigger.at) return undefined;
			const wrapped = object(Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value);
			const kind = wrapped && shortName(wrapped.condition ?? wrapped.type) === 'entity_properties' && 'predicate' in wrapped;
			if (kind && !(only(wrapped, 'condition', 'type', 'entity', 'predicate') && wrapped.entity === 'this')) return undefined;
			const predicate = kind ? object(wrapped.predicate) : wrapped;
			return only(predicate, 'type', 'minecraft:entity_type') ? full(one(predicate!.type ?? predicate!['minecraft:entity_type'])) : undefined;
		}
		case 'block': {
			if (/^blocks?$/.test(key)) return full(one(value));
			const test = object(Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value);
			return key === 'location' && only(test, 'condition', 'type', 'block', 'blocks') ? full(one(test!.block ?? test!.blocks)) : undefined;
		}
		case 'recipe':
			return /^(recipe|recipes|recipe_id)$/.test(key) ? full(one(value)) : undefined;
		case 'loot_table':
			return /^loot_tables?$/.test(key) ? full(one(value)) : undefined;
		default:
			return key === trigger.at ? full(one(value)) : undefined;
	}
}

/** A criterion with another thing, as packs of this format write it. An empty name is any. */
export function criterionFor(name: string, thing: string, format: number): Json {
	const trigger = TRIGGERS[name];
	const out: Json = { trigger: `minecraft:${name}` };
	if (!trigger?.thing || !thing) return out;
	const id = withSpace(thing);
	const at = trigger.at!;
	const plural = format >= 121;
	const item = (): Json => (format >= 41 ? { items: id } : id.startsWith('#') ? { tag: id.slice(1) } : format < 7 ? { item: id } : { items: [id] });
	const conditions: Json =
		trigger.thing === 'item'
			? { [at]: at === 'items' ? [item()] : item() }
			: trigger.thing === 'entity'
				? { [at]: entity(id, format) }
				: trigger.thing === 'block'
					? at === 'location' && format >= 15
						? { location: plural ? { type: 'minecraft:match_block', blocks: id } : [{ condition: 'minecraft:block_state_property', block: id }] }
						: { [plural ? 'blocks' : 'block']: id }
					: trigger.thing === 'recipe'
						? { [plural ? 'recipes' : at]: id }
						: trigger.thing === 'loot_table'
							? { [plural ? 'loot_tables' : at]: id }
							: { [at]: id };
	return { ...out, conditions };
}
function entity(id: string, format: number): unknown {
	const predicate = { [format >= 107 ? 'minecraft:entity_type' : 'type']: id };
	return format >= 121 ? { type: 'minecraft:entity_properties', entity: 'this', predicate } : [{ condition: 'minecraft:entity_properties', entity: 'this', predicate }];
}

export const criteriaOf = (json: Json): [string, Json][] => Object.entries(object(json.criteria) ?? {}).filter((e): e is [string, Json] => !!object(e[1]));

/** Whether all criteria are needed, any one of them, or something in between. */
export function needOf(json: Json): 'all' | 'any' | 'other' {
	const names = criteriaOf(json).map(([n]) => n);
	const groups = json.requirements;
	if (!Array.isArray(groups) || !groups.length) return 'all';
	if (groups.length === names.length && groups.every((g) => Array.isArray(g) && g.length === 1) && new Set(groups.flat()).size === names.length) return 'all';
	return groups.length === 1 && Array.isArray(groups[0]) && names.every((n) => (groups[0] as unknown[]).includes(n)) ? 'any' : 'other';
}
export function withNeed(json: Json, need: 'all' | 'any'): Json {
	const { requirements: _, ...rest } = json;
	const names = criteriaOf(json).map(([n]) => n);
	return need === 'any' && names.length > 1 ? { ...rest, requirements: [names] } : rest;
}
/** Changes the criteria and keeps what is needed in step: a renamed one stays in its place, a new one joins the others. */
export function withCriteria(json: Json, criteria: [string, Json][], renamed: Record<string, string> = {}): Json {
	const need = needOf(json);
	const next: Json = { ...json, criteria: Object.fromEntries(criteria) };
	if (need !== 'other') return withNeed(next, need);
	const names = new Set(criteria.map(([n]) => n));
	const groups = (json.requirements as unknown[]).flatMap((g) => {
		const kept = (Array.isArray(g) ? g : [g]).map((n) => renamed[String(n)] ?? String(n)).filter((n) => names.has(n));
		return kept.length ? [kept] : [];
	});
	const used = new Set(groups.flat());
	return { ...next, requirements: [...groups, ...[...names].filter((n) => !used.has(n)).map((n) => [n])] };
}
export function freeName(json: Json, wish: string): string {
	const names = new Set(criteriaOf(json).map(([n]) => n));
	const base = wish.replace(/^#?[^:]*:/, '').replace(/[^\w/.-]+/g, '_') || 'criterion';
	for (let i = 1; ; i++) {
		const name = i === 1 ? base : `${base}_${i}`;
		if (!names.has(name)) return name;
	}
}

/** Text that is typed as it is; undefined for texts in parts, translated ones and so on. */
export function plainText(value: unknown): string | undefined {
	if (value === undefined) return '';
	if (typeof value === 'string') return value;
	const o = object(value);
	return o && typeof o.text === 'string' && !('extra' in o) ? o.text : undefined;
}
export const withText = (before: unknown, text: string): unknown => (object(before) ? { ...object(before), text } : text);
/** Text of any kind in words, to show. */
export function wordsIn(value: unknown): string {
	if (typeof value === 'string' || typeof value === 'number') return String(value);
	if (Array.isArray(value)) return value.map(wordsIn).join('');
	const o = object(value);
	if (!o) return '';
	return `${o.text ?? o.fallback ?? (typeof o.translate === 'string' ? o.translate : '')}${Array.isArray(o.extra) ? o.extra.map(wordsIn).join('') : ''}`;
}

export const displayOf = (json: Json): Json | undefined => object(json.display);
export const iconOf = (json: Json): string => {
	const icon = object(displayOf(json)?.icon);
	const id = icon?.id ?? icon?.item ?? displayOf(json)?.icon;
	return typeof id === 'string' ? id : '';
};
export const withIcon = (id: string, format: number): Json => ({ [format >= 41 ? 'id' : 'item']: withSpace(id) });
export const BACKGROUNDS = ['stone', 'adventure', 'end', 'husbandry', 'nether'];
export const backgroundFor = (name: string, format: number): string => (format >= 71 ? `minecraft:gui/advancements/backgrounds/${name}` : `minecraft:textures/gui/advancements/backgrounds/${name}.png`);
/** The background when it is one of the game. */
export const backgroundOf = (json: Json): string => /advancements\/backgrounds\/(\w+)(\.png)?$/.exec(String(displayOf(json)?.background ?? ''))?.[1] ?? '';

/** Sets a value, or leaves it out when it is what the game takes anyway. */
export function put(o: Json | undefined, key: string, value: unknown, otherwise?: unknown): Json {
	const next: Json = { ...o };
	if (value === undefined || value === '' || value === otherwise || (Array.isArray(value) && !value.length)) delete next[key];
	else next[key] = value;
	return next;
}
export const newAdvancement = (format: number): Json => ({ display: { icon: withIcon('stone', format), title: 'New advancement', description: '', background: backgroundFor('stone', format) }, criteria: { start: { trigger: 'minecraft:tick' } } });

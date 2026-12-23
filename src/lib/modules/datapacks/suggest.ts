import { expectedAfter, usagesOf, commandNames, wordsIn, type Expected } from './commands';
import { gameIds, type IdKind } from './ids';
import type { Kind, PackIndex } from './pack';

export interface Suggestion {
	label: string;
	insert: string;
	detail?: string;
	/** Which picture it has, as in VS Code. */
	kind: number;
	/** Where the word that it replaces starts, in the line. */
	from: number;
}
const ICON = { command: 13, word: 11, id: 19, name: 5, value: 12 };

const SLOTS = 'weapon.mainhand weapon.offhand armor.head armor.chest armor.legs armor.feet armor.body contents hotbar.0 inventory.0 enderchest.0 container.0 horse.saddle horse.chest player.cursor hotbar.* inventory.* container.* weapon.* armor.*'.split(' ');
const VALUES: Record<string, string[]> = {
	bool: ['true', 'false'],
	dimension: ['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end'],
	slot: SLOTS,
	colour: 'reset black dark_blue dark_green dark_aqua dark_red dark_purple gold gray dark_gray blue green aqua red light_purple yellow white'.split(' '),
	axes: ['x', 'y', 'z', 'xz', 'xyz'],
	time: ['1d', '1s', '20t'],
	criterion: 'dummy trigger deathCount playerKillCount totalKillCount health food air armor xp level minecraft.used: minecraft.mined: minecraft.crafted: minecraft.killed: minecraft.custom:minecraft.jump minecraft.custom:minecraft.leave_game minecraft.custom:minecraft.play_time'.split(' '),
	gamerule: 'advance_time advance_weather keep_inventory mob_griefing spawn_mobs show_death_messages immediate_respawn random_tick_speed fall_damage fire_damage drowning_damage natural_health_regeneration players_sleeping_percentage command_block_output send_command_feedback max_command_sequence_length doDaylightCycle doWeatherCycle keepInventory mobGriefing doMobSpawning commandBlockOutput sendCommandFeedback doImmediateRespawn randomTickSpeed maxCommandChainLength'.split(' '),
	attribute: 'armor armor_toughness attack_damage attack_knockback attack_speed block_break_speed block_interaction_range entity_interaction_range fall_damage_multiplier flying_speed follow_range gravity jump_strength knockback_resistance luck max_absorption max_health mining_efficiency movement_speed safe_fall_distance scale sneaking_speed step_height submerged_mining_speed sweeping_damage_ratio water_movement_efficiency'.split(' ').map((a) => `minecraft:${a}`),
	particle: 'angry_villager ash block bubble campfire_cosy_smoke cherry_leaves cloud composter crit damage_indicator dragon_breath dust effect enchant enchanted_hit end_rod explosion explosion_emitter firework flame flash glow happy_villager heart instant_effect item large_smoke lava note poof portal smoke snowflake soul soul_fire_flame splash sweep_attack totem_of_undying wax_on witch'.split(' ').map((a) => `minecraft:${a}`),
	json: ['""', '{"text":""}', '{"score":{"name":"@s","objective":""}}', '{"selector":"@s"}'],
	nbt: ['{}', '[]']
};
const SELECTORS: [string, string][] = [
	['@s', 'what runs the command'],
	['@a', 'all players'],
	['@p', 'nearest player'],
	['@r', 'random player'],
	['@e', 'all entities'],
	['@n', 'nearest entity']
];
const FILTERS: Record<string, string[]> = {
	advancements: ['{}'], distance: ['..5', '1..'], dx: [], dy: [], dz: [], gamemode: ['survival', 'creative', 'adventure', 'spectator', '!spectator'], level: ['1..'], limit: ['1'], name: [], nbt: ['{}'], predicate: [], scores: ['{}'], sort: ['nearest', 'furthest', 'random', 'arbitrary'], tag: [], team: [], type: [], x: [], x_rotation: [], y: [], y_rotation: [], z: []
};
const GAME: Record<string, IdKind> = { item: 'item', block: 'block', entity: 'entity', effect: 'effect', enchantment: 'enchantment', biome: 'biome' };
const PACK: Record<string, Kind> = { function: 'function', advancement: 'advancement', recipe: 'recipe', loot_table: 'loot_table', predicate: 'predicate', item_modifier: 'item_modifier', structure: 'structure' };
const NAMES: Record<string, Exclude<keyof PackIndex, 'files'>> = { objective: 'objectives', tag: 'tags', team: 'teams', bossbar: 'bossbars', storage: 'storages' };

/** What can be typed at the end of `line`. */
export async function suggest(line: string, pack: PackIndex | undefined): Promise<Suggestion[]> {
	const start = /^\s*\$?/.exec(line)![0].length;
	const text = line.slice(start);
	if (text.startsWith('#')) return [];
	const words = wordsIn(text);
	const last = words.at(-1);
	const typing = last && last.to === text.length && !(/\s$/.test(text) && !/[[{"]/.test(last.text)) ? words.pop()! : { text: '', from: text.length, to: text.length };
	const out: Suggestion[] = [];
	const from = start + typing.from;
	for (const expected of expectedAfter(words.map((w, i) => (i ? w.text : w.text.replace('/', ''))))) out.push(...(await values(expected, typing.text, from, pack)));
	const seen = new Set<string>();
	return out.filter((s) => !seen.has(s.insert) && seen.add(s.insert));
}

async function values(expected: Expected, typed: string, from: number, pack: PackIndex | undefined): Promise<Suggestion[]> {
	if ('words' in expected) return expected.words.map((w) => ({ label: w, insert: w, kind: ICON.word, from }));
	const { kind, index } = expected;
	const plain = (list: string[], icon = ICON.value, detail?: string): Suggestion[] => list.map((v) => ({ label: v, insert: v, kind: icon, from, ...(detail && { detail }) }));
	if (kind === 'command') return commandNames().map((c) => ({ label: c, insert: c, kind: ICON.command, from: typed.startsWith('/') ? from + 1 : from, detail: usagesOf(c)[0]?.replace(/^\S+ ?/, '') }));
	if (kind === 'pos' || kind === 'vector' || kind === 'column') return plain(index ? ['~', '^'].slice(0, typed ? 0 : 2) : typed ? [] : [Array(kind === 'column' ? 2 : 3).fill('~').join(' '), ...(kind === 'column' ? [] : ['^ ^ ^'])]);
	if (kind === 'target' || kind === 'score_holder') {
		const open = typed.lastIndexOf('[');
		if (/^@[a-z]\[/.test(typed)) return typed.endsWith(']') || open !== typed.indexOf('[') ? [] : filters(typed, from, pack);
		return SELECTORS.map(([s, detail]) => ({ label: s, insert: s, detail, kind: ICON.name, from }));
	}
	// What is inside the brackets of an item or block depends on the thing itself.
	if (/[[{]/.test(typed)) return [];
	if (GAME[kind]) return ids(GAME[kind], typed, from, pack, kind === 'block' || kind === 'item');
	if (PACK[kind]) return packIds(PACK[kind], typed, from, pack, kind === 'function');
	if (NAMES[kind]) return plain(pack?.[NAMES[kind]] ?? [], ICON.name);
	return plain(VALUES[kind] ?? []);
}

async function ids(kind: IdKind, typed: string, from: number, pack: PackIndex | undefined, tags: boolean): Promise<Suggestion[]> {
	const all = await gameIds();
	const space = typed.includes(':');
	const out = all[kind].map((id): Suggestion => ({ label: space ? `minecraft:${id}` : id, insert: space ? `minecraft:${id}` : id, kind: ICON.id, from }));
	if (tags && typed.startsWith('#')) return tagIds(kind, from, pack, kind === 'item' ? all.itemTag : []);
	return out;
}
const tagIds = (of: string, from: number, pack: PackIndex | undefined, game: string[]): Suggestion[] => [
	...[...(pack?.files.values() ?? [])].filter((r) => r.kind === 'tag' && r.of === of).map((r) => ({ label: `#${r.id}`, insert: `#${r.id}`, kind: ICON.id, from })),
	...game.map((t) => ({ label: `#minecraft:${t}`, insert: `#minecraft:${t}`, kind: ICON.id, from }))
];
function packIds(kind: Kind, typed: string, from: number, pack: PackIndex | undefined, tags: boolean): Suggestion[] {
	if (tags && typed.startsWith('#')) return tagIds(kind, from, pack, []);
	return [...(pack?.files.values() ?? [])].filter((r) => r.kind === kind).map((r) => ({ label: r.id, insert: r.id, kind: ICON.name, from }));
}

/** Inside `@e[…]`: the names of the filters, and values of the one that is typed. */
async function filters(typed: string, from: number, pack: PackIndex | undefined): Promise<Suggestion[]> {
	const inside = typed.slice(typed.indexOf('[') + 1);
	let start = 0;
	let depth = 0;
	let quoted = false;
	for (let i = 0; i < inside.length; i++) {
		if (inside[i] === '"') quoted = !quoted;
		if (quoted) continue;
		if (inside[i] === '{') depth++;
		if (inside[i] === '}') depth--;
		if (inside[i] === ',' && !depth) start = i + 1;
	}
	if (depth || quoted) return [];
	const offset = from + typed.indexOf('[') + 1;
	const part = inside.slice(start);
	const equals = part.indexOf('=');
	if (equals < 0) {
		const lead = /^\s*/.exec(part)![0].length;
		return Object.keys(FILTERS).map((f) => ({ label: f, insert: `${f}=`, kind: ICON.word, from: offset + start + lead }));
	}
	const name = part.slice(0, equals).trim();
	const value = part.slice(equals + 1);
	const not = /^\s*!?/.exec(value)![0].length;
	const at = offset + start + equals + 1 + not;
	const list = (values: string[]) => values.map((v) => ({ label: v, insert: v, kind: ICON.value, from: at }));
	if (name === 'type') return ids('entity', value.slice(not), at, pack, false);
	if (name === 'tag') return list(pack?.tags ?? []);
	if (name === 'team') return list(pack?.teams ?? []);
	if (name === 'predicate') return packIds('predicate', value.slice(not), at, pack, false);
	return list((FILTERS[name] ?? []).filter((v) => !not || !v.startsWith('!')));
}

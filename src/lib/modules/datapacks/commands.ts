/**
 * How the commands of Minecraft Java Edition are written. One way of writing
 * a line: words with `|` between choices, `<kind:name>` for a value, and `?`
 * before the first thing that may be left out.
 */
const USAGES = `
advancement grant|revoke <target> everything
advancement grant|revoke <target> only <advancement> ?<text:criterion>
advancement grant|revoke <target> from|through|until <advancement>
attribute <target> <attribute> get ?<number:scale>
attribute <target> <attribute> base get ?<number:scale>
attribute <target> <attribute> base set <number:value>
attribute <target> <attribute> base reset
attribute <target> <attribute> modifier add <id> <number:value> add_value|add_multiplied_base|add_multiplied_total
attribute <target> <attribute> modifier remove <id>
attribute <target> <attribute> modifier value get <id> ?<number:scale>
bossbar add <bossbar> <json:name>
bossbar get <bossbar> max|players|value|visible
bossbar list
bossbar remove <bossbar>
bossbar set <bossbar> color blue|green|pink|purple|red|white|yellow
bossbar set <bossbar> max|value <number>
bossbar set <bossbar> name <json:name>
bossbar set <bossbar> players ?<target>
bossbar set <bossbar> style progress|notched_6|notched_10|notched_12|notched_20
bossbar set <bossbar> visible true|false
clear ?<target> <item> <number:most>
clone <pos:from> <pos:to> <pos:goal> ?replace|masked force|move|normal
clone <pos:from> <pos:to> <pos:goal> filtered <block> ?force|move|normal
clone from <dimension> <pos:from> <pos:to> to <dimension> <pos:goal> ?replace|masked force|move|normal
damage <target> <number:amount> ?<id:damage type> at <pos>
damage <target> <number:amount> <id:damage type> by <target:entity> ?from <target:cause>
data get block <pos> ?<path> <number:scale>
data get entity <target> ?<path> <number:scale>
data get storage <storage> ?<path> <number:scale>
data merge block <pos> <nbt>
data merge entity <target> <nbt>
data merge storage <storage> <nbt>
data remove block <pos> <path>
data remove entity <target> <path>
data remove storage <storage> <path>
data modify block <pos> <path> append|merge|prepend|set value <nbt>
data modify block <pos> <path> append|merge|prepend|set from|string block <pos:source> ?<path>
data modify block <pos> <path> append|merge|prepend|set from|string entity <target:source> ?<path>
data modify block <pos> <path> append|merge|prepend|set from|string storage <storage:source> ?<path>
data modify block <pos> <path> insert <number:index> value <nbt>
data modify entity <target> <path> append|merge|prepend|set value <nbt>
data modify entity <target> <path> append|merge|prepend|set from|string block <pos:source> ?<path>
data modify entity <target> <path> append|merge|prepend|set from|string entity <target:source> ?<path>
data modify entity <target> <path> append|merge|prepend|set from|string storage <storage:source> ?<path>
data modify entity <target> <path> insert <number:index> value <nbt>
data modify storage <storage> <path> append|merge|prepend|set value <nbt>
data modify storage <storage> <path> append|merge|prepend|set from|string block <pos:source> ?<path>
data modify storage <storage> <path> append|merge|prepend|set from|string entity <target:source> ?<path>
data modify storage <storage> <path> append|merge|prepend|set from|string storage <storage:source> ?<path>
data modify storage <storage> <path> insert <number:index> value <nbt>
datapack disable|enable <text:pack>
datapack list ?available|enabled
defaultgamemode survival|creative|adventure|spectator
difficulty ?peaceful|easy|normal|hard
effect clear ?<target> <effect>
effect give <target> <effect> ?<time:seconds> <number:amplifier> true|false
enchant <target> <enchantment> ?<number:level>
experience add|set <target> <number:amount> ?points|levels
experience query <target> points|levels
fill <pos:from> <pos:to> <block> ?destroy|hollow|keep|outline|strict
fill <pos:from> <pos:to> <block> replace ?<block:filter>
fillbiome <pos:from> <pos:to> <biome> ?replace <biome:filter>
forceload add|remove <column:from> ?<column:to>
forceload query ?<column>
forceload remove all
function <function> ?<nbt:arguments>
function <function> with block <pos> ?<path>
function <function> with entity <target> ?<path>
function <function> with storage <storage> ?<path>
gamemode survival|creative|adventure|spectator ?<target>
gamerule <gamerule> ?<text:value>
give <target> <item> ?<number:count>
item modify block <pos> <slot> <item_modifier>
item modify entity <target> <slot> <item_modifier>
item replace block <pos> <slot> with <item> ?<number:count>
item replace block <pos> <slot> from block <pos:source> <slot> ?<item_modifier>
item replace block <pos> <slot> from entity <target:source> <slot> ?<item_modifier>
item replace entity <target> <slot> with <item> ?<number:count>
item replace entity <target> <slot> from block <pos:source> <slot> ?<item_modifier>
item replace entity <target> <slot> from entity <target:source> <slot> ?<item_modifier>
kill ?<target>
list ?uuids
locate biome <biome>
locate structure|poi <id>
loot give <target> loot <loot_table>
loot give <target> kill <target:victim>
loot give <target> mine <pos> ?<item:tool>
loot give <target> fish <loot_table> <pos> ?<item:tool>
loot insert <pos> loot <loot_table>
loot insert <pos> kill <target:victim>
loot insert <pos> mine <pos> ?<item:tool>
loot spawn <pos> loot <loot_table>
loot spawn <pos> kill <target:victim>
loot spawn <pos> mine <pos> ?<item:tool>
loot replace block <pos> <slot> loot <loot_table>
loot replace entity <target> <slot> loot <loot_table>
me <rest:text>
msg <target> <rest:text>
particle <particle> ?<pos> <vector:spread> <number:speed> <number:count> force|normal <target:viewers>
place feature|jigsaw|structure <id> ?<pos>
place template <structure> ?<pos> none|clockwise_90|counterclockwise_90|180 none|front_back|left_right
playsound <sound> ?master|music|record|weather|block|hostile|neutral|player|ambient|voice|ui <target> <pos> <number:volume> <number:pitch>
random value|roll <range> ?<id:sequence>
random reset <id:sequence> ?<number:seed>
recipe give|take <target> <recipe>
reload
return <number:value>
return fail
return run <command>
ride <target> dismount
ride <target> mount <target:vehicle>
rotate <target> <column:rotation>
rotate <target> facing <pos>
rotate <target> facing entity <target:goal> ?eyes|feet
say <rest:text>
schedule clear <function>
schedule function <function> <time> ?append|replace
scoreboard objectives add <word:name> <criterion> ?<json:display name>
scoreboard objectives list
scoreboard objectives modify <objective> displayname <json:name>
scoreboard objectives modify <objective> displayautoupdate true|false
scoreboard objectives modify <objective> numberformat blank|fixed|styled ?<json>
scoreboard objectives modify <objective> rendertype hearts|integer
scoreboard objectives remove <objective>
scoreboard objectives setdisplay list|sidebar|below_name ?<objective>
scoreboard players add|remove|set <score_holder> <objective> <number:value>
scoreboard players display name <score_holder> <objective> ?<json:name>
scoreboard players display numberformat <score_holder> <objective> ?blank|fixed|styled <json>
scoreboard players enable <score_holder> <objective>
scoreboard players get <score_holder> <objective>
scoreboard players list ?<score_holder>
scoreboard players operation <score_holder> <objective> =|+=|-=|*=|/=|%=|<|>|>< <score_holder:source> <objective>
scoreboard players reset <score_holder> ?<objective>
seed
setblock <pos> <block> ?destroy|keep|replace|strict
setworldspawn ?<pos> <number:angle>
spawnpoint ?<target> <pos> <number:angle>
spectate ?<target> <target:player>
spreadplayers <column:centre> <number:distance> <number:furthest> true|false <target>
spreadplayers <column:centre> <number:distance> <number:furthest> under <number:height> true|false <target>
stopsound <target> ?*|master|music|record|weather|block|hostile|neutral|player|ambient|voice|ui <sound>
summon <entity> ?<pos> <nbt>
tag <target> add|remove <tag>
tag <target> list
team add <word:name> ?<json:display name>
team empty|remove <team>
team join <team> ?<score_holder:members>
team leave <score_holder:members>
team list ?<team>
team modify <team> collisionRule always|never|pushOtherTeams|pushOwnTeam
team modify <team> color <colour>
team modify <team> deathMessageVisibility|nametagVisibility always|never|hideForOtherTeams|hideForOwnTeam
team modify <team> displayName|prefix|suffix <json>
team modify <team> friendlyFire|seeFriendlyInvisibles true|false
teammsg <rest:text>
teleport <pos>
teleport <target>
teleport <target> <target:goal>
teleport <target> <pos> ?<column:rotation>
teleport <target> <pos> facing <pos:look at>
teleport <target> <pos> facing entity <target:look at> ?eyes|feet
tellraw <target> <json:message>
tick freeze|unfreeze|query
tick rate <number>
tick sprint|step <time>
tick sprint|step stop
time add <time>
time query day|daytime|gametime
time set day|midnight|night|noon
time set <time>
title <target> actionbar|subtitle|title <json:text>
title <target> clear|reset
title <target> times <time:in> <time:stay> <time:out>
trigger <objective> ?add|set <number>
weather clear|rain|thunder ?<time>
worldborder add|set <number:width> ?<time>
worldborder center <column>
worldborder damage amount|buffer <number>
worldborder get
worldborder warning distance|time <number>
`;
const EXECUTE = `
align <axes>
anchored eyes|feet
as <target>
at <target>
facing <pos>
facing entity <target> eyes|feet
if|unless biome <pos> <biome>
if|unless block <pos> <block>
if|unless blocks <pos:from> <pos:to> <pos:goal> all|masked
if|unless data block <pos> <path>
if|unless data entity <target> <path>
if|unless data storage <storage> <path>
if|unless dimension <dimension>
if|unless entity <target>
if|unless function <function>
if|unless items block <pos> <slot> <item>
if|unless items entity <target> <slot> <item>
if|unless loaded <pos>
if|unless predicate <predicate>
if|unless score <score_holder> <objective> matches <range>
if|unless score <score_holder> <objective> =|<|<=|>|>= <score_holder:source> <objective>
in <dimension>
on attacker|controller|leasher|origin|owner|passengers|target|vehicle
positioned <pos>
positioned as <target>
positioned over world_surface|motion_blocking|motion_blocking_no_leaves|ocean_floor
rotated <column:rotation>
rotated as <target>
run <command>
store result|success block <pos> <path> byte|short|int|long|float|double <number:scale>
store result|success bossbar <bossbar> max|value
store result|success entity <target> <path> byte|short|int|long|float|double <number:scale>
store result|success score <score_holder> <objective>
store result|success storage <storage> <path> byte|short|int|long|float|double <number:scale>
summon <entity>
`;
const ALIASES: Record<string, string> = { tp: 'teleport', xp: 'experience', w: 'msg', tell: 'msg', tm: 'teammsg' };

interface Part {
	words?: string[];
	kind?: string;
	/** How many words it takes. */
	size: number;
	text: string;
}
interface Usage {
	name: string;
	parts: Part[];
	text: string;
}
const SIZES: Record<string, number> = { pos: 3, vector: 3, column: 2 };

function readUsage(line: string): Usage {
	const parts = line.match(/\??(?:<[^>\s][^>]*>|\S+)/g)!.map((raw): Part => {
		const part = raw.replace(/^\?/, '');
		// `<`, `<=` and `>` are also words themselves.
		const value = /^<([a-z_]+)(?::([^>]+))?>$/.exec(part);
		return value ? { kind: value[1], size: SIZES[value[1]!] ?? 1, text: `<${value[2] ?? value[1]!.replace(/_/g, ' ')}>` } : { words: part.split('|'), size: 1, text: part };
	});
	const optional = line.indexOf('?');
	const text = parts.map((p) => p.text).join(' ');
	const before = optional < 0 ? undefined : line.slice(0, optional).trim().match(/<[^>\s][^>]*>|\S+/g)!.length;
	return { name: parts[0]!.words![0]!, parts, text: before === undefined ? text : `${parts.slice(0, before).map((p) => p.text).join(' ')} [${parts.slice(before).map((p) => p.text).join(' ')}]` };
}
const readAll = (text: string) => text.trim().split('\n').map(readUsage);
const COMMANDS = new Map<string, Usage[]>();
for (const usage of readAll(USAGES)) COMMANDS.set(usage.name, [...(COMMANDS.get(usage.name) ?? []), usage]);
const STEPS = readAll(EXECUTE);

export const commandNames = (): string[] => [...COMMANDS.keys(), 'execute', ...Object.keys(ALIASES)].sort();
export function usagesOf(name: string): string[] {
	if (name === 'execute') return STEPS.map((u) => `execute … ${u.text}`);
	return (COMMANDS.get(ALIASES[name] ?? name) ?? []).map((u) => u.text.replace(/^\S+/, name));
}

export interface Word {
	text: string;
	from: number;
	to: number;
}
/** The words of a line; brackets and quotes keep what is in them together. */
export function wordsIn(line: string): Word[] {
	const words: Word[] = [];
	let from = -1;
	let depth = 0;
	let quote = '';
	for (let i = 0; i <= line.length; i++) {
		const c = line[i];
		if (c === undefined || (/\s/.test(c) && !depth && !quote)) {
			if (from >= 0) words.push({ text: line.slice(from, i), from, to: i });
			from = -1;
			continue;
		}
		if (from < 0) from = i;
		if (quote) {
			if (c === '\\') i++;
			else if (c === quote) quote = '';
		} else if (depth && (c === '"' || c === "'")) quote = c;
		else if (c === '"' && from === i) quote = c;
		else if ('[{('.includes(c)) depth++;
		else if (']})'.includes(c)) depth = Math.max(0, depth - 1);
	}
	return words;
}

/** What can stand at a place: one of some words, or a value of a kind. */
export type Expected = { words: string[] } | { kind: string; index: number };
interface State {
	usage: Usage | undefined;
	/** Which part comes next, and which word of it. */
	at: number;
	within: number;
	step: boolean;
}

const START: State = { usage: undefined, at: 0, within: 0, step: false };
const stepStates = (): State[] => STEPS.map((usage) => ({ usage, at: 0, within: 0, step: true }));

function fits(part: Part, text: string): boolean {
	if (text.includes('$(')) return true;
	if (part.words) return part.words.includes(text);
	if (part.kind === 'pos' || part.kind === 'vector' || part.kind === 'column') return /^[~^]?-?[\d.]*$/.test(text);
	if (part.kind === 'number') return /^-?[\d.]+$/.test(text);
	if (part.kind === 'range') return /^-?[\d.]*(\.\.)?-?[\d.]*$/.test(text);
	if (part.kind === 'time') return /^([\d.]+[dst]?|infinite)$/.test(text);
	return true;
}

function next(states: State[], word: string): State[] {
	const out: State[] = [];
	for (const s of states) {
		if (!s.usage) {
			if (word === 'execute') out.push(...stepStates());
			else for (const usage of COMMANDS.get(ALIASES[word] ?? word) ?? []) out.push(...settle({ usage, at: 1, within: 0, step: false }));
			continue;
		}
		const part = s.usage.parts[s.at];
		if (!part || !fits(part, word)) continue;
		if (part.kind === 'rest') out.push(s);
		else if (s.within + 1 < part.size) out.push({ ...s, within: s.within + 1 });
		else out.push(...settle({ ...s, at: s.at + 1, within: 0 }));
	}
	return out;
}
/** After the last part of a step of `execute` the next step comes, and after `run` a whole command. */
function settle(s: State): State[] {
	const part = s.usage!.parts[s.at];
	if (part?.kind === 'command') return [START];
	if (!part) return s.step ? stepStates() : [];
	return [s];
}

/** What can come after these words of a command. */
export function expectedAfter(words: string[]): Expected[] {
	let states = [START];
	for (const word of words) states = next(states, word);
	const out: Expected[] = [];
	const seen = new Set<string>();
	for (const s of states) {
		if (!s.usage) {
			out.push({ kind: 'command', index: 0 });
			continue;
		}
		const part = s.usage.parts[s.at];
		if (!part) continue;
		const key = part.words ? part.text : `<${part.kind} ${s.within}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(part.words ? { words: part.words } : { kind: part.kind!, index: s.within });
	}
	return out;
}

/** Of each word of a command: what it can be, of what can stand there. Nothing from where the line is not understood. */
export function placesOf(words: string[]): Expected[][] {
	let states = [START];
	return words.map((word) => {
		const here = states.flatMap((s): Expected[] => {
			if (!s.usage) return [{ kind: 'command', index: 0 }];
			const part = s.usage.parts[s.at];
			if (!part || !fits(part, word)) return [];
			return [part.words ? { words: part.words } : { kind: part.kind!, index: s.within }];
		});
		states = next(states, word);
		return here;
	});
}

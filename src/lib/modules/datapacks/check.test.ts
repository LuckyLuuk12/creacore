import { expect, it, vi } from 'vitest';
vi.mock('#lib/app/native-project.ts', () => ({}));
import { checkFile, known } from './check';
import { namesIn, resourceOf, type Resource } from './pack';

const made = ['scoreboard objectives add kills dummy\nteam add red'];
const files = new Map(['data/me/function/start.mcfunction', 'data/me/loot_table/chest.json', 'data/me/recipe/stick.json', 'data/me/advancement/root.json', 'data/me/tags/function/all.json', 'data/me/tags/block/soft.json'].map((f) => [f, resourceOf(f)!]));
async function found(text: string, resource: Resource = { kind: 'function', id: 'me:a' }, format = 121, texts = made) {
	return (await checkFile(text, resource, await known({ files, ...namesIn(texts) }, format))).map((p) => `${text.slice(p.from, p.to)}: ${p.message}`);
}

it('finds names in commands', async () => {
	expect(await found('give @s diamnd\n  setblock ~ ~ ~ minecraft:stome[a=b]{c:1}\nsumon zombie')).toEqual(['diamnd: There is no item diamnd. Did you mean diamond?', 'minecraft:stome: There is no block stome. Did you mean stone?', 'sumon: There is no command sumon. Did you mean summon?']);
	expect(await found('execute as @e[type=!zombi,limit=1] run function me:strat')).toEqual(['zombi: There is no entity zombi. Did you mean zombie?', 'me:strat: This pack has no function me:strat. Did you mean me:start?']);
	expect(await found('scoreboard players add @s kill 1\nteam join blue')).toEqual(['kill: No function of this pack makes the objective kill. Did you mean kills?', 'blue: No function of this pack makes the team blue.']);
	expect(await found('give @s \\\n\tdiamnd')).toEqual(['diamnd: There is no item diamnd. Did you mean diamond?']);
	expect(await found('function #me:al')).toEqual(['#me:al: This pack has no function tag #me:al. Did you mean me:all?']);
});
it('leaves what is right or cannot be known', async () => {
	expect(await found('# give @s diamnd\nsay give @s diamnd\ngive @s diamond[custom_name="x"] 2\nfunction me:start\nfunction #me:all\nfunction other:x\ngive @s mod:thing\n$give @s $(item)\n$function me:$(name)\nclear @s *\nloot give @s mine ~ ~ ~ mainhand\ntp @s ~ ~ ~\nkill @e[type=#minecraft:undead]\nop me\nscoreboard players set #a kills 1\nexecute if block ~ ~ ~ #me:soft run say hi\nsummon zombie ~ ~ ~ {type:zombi}')).toEqual([]);
	expect(await found('scoreboard players set @s x 1', undefined, 121, ['scoreboard objectives add a dummy\n$scoreboard objectives add $(n) dummy'])).toEqual([]);
	expect(await found('scoreboard players set @s x 1', undefined, 121, [''])).toEqual([]);
});
it('knows what things were called', async () => {
	expect(await found('give @s grass', undefined, 15)).toEqual([]);
	expect(await found('give @s grass')).toEqual(['grass: grass is called short_grass in the version this pack is for.']);
});
it('finds names in JSON', async () => {
	const at = (path: string, json: unknown) => found(JSON.stringify(json), resourceOf(path)!);
	expect(await at('data/me/tags/item/a.json', { values: ['stone', 'ston', '#minecraft:planks', '#plank', { id: 'nothing_here', required: false }] })).toEqual(['ston: There is no item ston. Did you mean stone?', '#plank: There is no item tag #plank. Did you mean planks?']);
	expect(await at('data/me/recipe/a.json', { type: 'minecraft:crafting_shaped', key: { a: 'minecraft:stik', b: ['stone', { item: 'dirtt' }] }, pattern: ['ab'], result: { id: 'oak_plank', components: { x: { id: 'nope' } } } })).toHaveLength(3);
	expect(await at('data/me/loot_table/a.json', { pools: [{ entries: [{ type: 'minecraft:item', name: 'minecraft:aple' }, { type: 'loot_table', value: 'me:chst' }, { type: 'loot_table', value: 'minecraft:chests/x' }] }] })).toHaveLength(2);
	expect(await at('data/me/advancement/a.json', { parent: 'me:rot', display: { icon: { id: 'stone' }, title: 'stome' }, criteria: { a: { trigger: 'x', conditions: { items: [{ items: ['stome', 'stone'] }], entity: { predicate: { 'minecraft:entity_type': 'pigg' } } } } }, rewards: { function: 'me:nope', loot: ['me:chest'] } })).toHaveLength(4);
	expect(await found('{"values": [ "ston', resourceOf('data/me/tags/item/a.json'))).toEqual([]);
});

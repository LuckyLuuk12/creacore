import { expect, it, vi } from 'vitest';
vi.mock('#lib/app/native-project.ts', () => ({}));
import { folderOf, formatIn, locate, namesIn, packMeta, resourceOf, type PackIndex } from './pack';
import { suggest } from './suggest';

it('knows files by their place', () => {
	expect(locate('C:\\a\\data\\pack\\data\\me\\function\\x\\run.mcfunction')).toEqual({ root: 'C:\\a\\data\\pack', resource: { kind: 'function', id: 'me:x/run' } });
	expect(resourceOf('data/me/recipes/a.json')).toEqual({ kind: 'recipe', id: 'me:a' });
	expect(resourceOf('overlay_1/data/me/loot_table/chests/a.json')).toEqual({ kind: 'loot_table', id: 'me:chests/a' });
	expect(resourceOf('data/minecraft/tags/function/tick.json')).toEqual({ kind: 'tag', id: 'minecraft:tick', of: 'function' });
	expect([resourceOf('data/me/function/a.json'), resourceOf('src/data/recipe.json'), locate('/a/b.json')]).toEqual([undefined, undefined, undefined]);
	expect([formatIn(packMeta('', 48)), formatIn(packMeta('', 121)), folderOf('recipe', 41), folderOf('recipe', 48)]).toEqual([48, 121, 'recipes', 'recipe']);
});
it('suggests', async () => {
	const pack: PackIndex = { files: new Map([['a', { kind: 'function', id: 'me:start' }], ['b', { kind: 'tag', id: 'me:all', of: 'function' }]]), ...namesIn(['scoreboard objectives add kills dummy\ntag @s add boss\nexecute as @e[tag=!old,limit=1] run team add red']) };
	const at = async (line: string) => (await suggest(line, pack)).map((s) => `${s.from} ${s.insert}`);
	expect(await at('gi')).toContain('0 give');
	expect(await at('$/gi')).toContain('2 give');
	expect(await at('give @s dia')).toContain('8 diamond');
	expect(await at('give @s minecraft:dia')).toContain('8 minecraft:diamond');
	expect(await at('function ')).toEqual(['9 me:start']);
	expect(await at('function #m')).toEqual(['9 #me:all']);
	expect(await at('scoreboard players get @s ')).toEqual(['26 kills']);
	expect(await at('kill @e[ty')).toContain('8 type=');
	expect(await at('kill @e[type=!zom')).toContain('14 zombie');
	expect(await at('kill @e[type=zombie, tag=')).toEqual(['25 boss', '25 old']);
	expect(await at('kill @e[type=zombie,')).toContain('20 tag=');
	expect(await at('kill @e[nbt={a')).toEqual([]);
	expect(await at('setblock ')).toEqual(['9 ~ ~ ~', '9 ^ ^ ^']);
	expect(await at('execute as @a run ')).toContain('18 say');
	expect(await at('# gi')).toEqual([]);
	expect(await at('say hello ')).toEqual([]);
});

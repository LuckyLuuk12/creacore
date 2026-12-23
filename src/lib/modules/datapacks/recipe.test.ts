import { expect, it } from 'vitest';
import { chancesOf, countOf, extrasOf, isNew, newTable, readRange, renameEntry, roll, withCount } from './loot';
import { changeType, layout, readRecipe, styleFor, styleOf, writeRecipe, type Json } from './recipe';

const again = (json: Json, format = 1) => writeRecipe(json, readRecipe(json), styleOf(json, format));

it('keeps recipes of each version as they are', () => {
	for (const json of [
		{ type: 'minecraft:crafting_shaped', group: 'boat', key: { '#': { item: 'minecraft:acacia_planks' }, X: [{ tag: 'minecraft:logs' }, { item: 'minecraft:stick' }] }, pattern: ['# X', '###'], result: { item: 'minecraft:acacia_boat' } },
		{ type: 'minecraft:crafting_shaped', category: 'misc', key: { '#': 'minecraft:acacia_planks' }, pattern: ['# #', '###'], result: { count: 1, id: 'minecraft:acacia_boat' } },
		{ type: 'minecraft:crafting_shapeless', ingredients: ['#minecraft:logs'], result: { id: 'minecraft:stick', count: 4, components: { a: 1 } } },
		{ type: 'minecraft:stonecutting', count: 2, ingredient: { item: 'minecraft:andesite' }, result: 'minecraft:andesite_slab' },
		{ type: 'minecraft:smelting', category: 'food', cookingtime: 200, experience: 0.35, ingredient: 'minecraft:potato', result: { id: 'minecraft:baked_potato' } },
		{ type: 'minecraft:smithing_transform', addition: '#minecraft:netherite_tool_materials', base: 'minecraft:diamond_axe', result: { id: 'minecraft:netherite_axe' }, template: 'minecraft:netherite_upgrade_smithing_template' }
	] as Json[])
		expect(again(json)).toEqual(json);
});
it('changes recipes', () => {
	const json: Json = { type: 'crafting_shaped', key: { S: 'minecraft:stone' }, pattern: ['S'], result: { id: 'minecraft:stone', components: { a: 1 } } };
	const r = readRecipe(json);
	r.slots[4] = ['stick'];
	r.slots[0] = [];
	r.slots[7] = ['minecraft:stone'];
	r.slots[8] = ['#logs'];
	r.result = 'dirt';
	expect(writeRecipe(json, r, styleFor(121))).toEqual({ type: 'minecraft:crafting_shaped', key: { T: 'minecraft:stick', S: 'minecraft:stone', L: '#minecraft:logs' }, pattern: ['T ', 'SL'], result: { id: 'minecraft:dirt' } });
	const furnace = changeType(r, 'smelting');
	expect(writeRecipe(json, furnace, styleFor(10))).toEqual({ type: 'minecraft:smelting', ingredient: { item: 'minecraft:stick' }, result: 'minecraft:dirt', experience: 0.1, cookingtime: 200 });
	expect(layout('{\r\n\t"a": 1\r\n}\r\n', { b: 2 })).toBe('{\r\n\t"b": 2\r\n}\r\n');
});
it('reads and changes loot tables', () => {
	const old: Json = { type: 'minecraft:item', name: 'minecraft:bone', functions: [{ function: 'minecraft:set_count', count: { type: 'minecraft:uniform', min: 0, max: 2 } }, { function: 'minecraft:looting_enchant' }], conditions: [{ condition: 'minecraft:random_chance', chance: 0.025 }] };
	const fresh: Json = { type: 'minecraft:item', name: 'minecraft:bone', modifier: { type: 'minecraft:set_count', count: 3 }, condition: 'minecraft:tool/can_silk_touch' };
	expect([isNew({ pools: [old] }, 121), isNew({ pools: [fresh] }, 1), isNew({}, 107), isNew({}, 121)]).toEqual([false, true, false, true]);
	expect([countOf(old), countOf(fresh), extrasOf(old), extrasOf(fresh)]).toEqual([{ min: 0, max: 2 }, { min: 3, max: 3 }, ['2.5% chance', 'more with looting'], ['if tool/can silk touch']]);
	expect(withCount(old, { min: 1, max: 1 }, false).functions).toEqual([{ function: 'minecraft:looting_enchant' }]);
	expect(withCount(fresh, { min: 1, max: 1 }, true)).not.toHaveProperty('modifier');
	expect(withCount(fresh, { min: 5, max: 2 }, true).modifier).toEqual({ type: 'minecraft:set_count', count: { type: 'minecraft:uniform', min: 2, max: 5 } });
	expect(renameEntry(old, '#minecraft:logs', 121)).toMatchObject({ type: 'minecraft:tag', name: 'minecraft:logs', expand: true, functions: old.functions });
	expect([renameEntry({}, 'table:me:a', 30), renameEntry({}, 'table:me:a', 41)]).toEqual([{ type: 'minecraft:loot_table', name: 'me:a' }, { type: 'minecraft:loot_table', value: 'me:a' }]);
	expect(readRange({ type: 'minecraft:binomial', n: 1, p: 1 })).toBeUndefined();
	const pool = { rolls: 4, entries: [{ type: 'item', name: 'a', weight: 3 }, { type: 'empty' }] };
	expect(chancesOf(pool)).toEqual([0.75, 0.25]);
	let n = 0;
	expect(roll({ pools: [pool] }, () => [0, 0.1, 0, 0.8, 0.7, 0, 0.9][n++] ?? 0)).toEqual([{ name: 'a', count: 2 }]);
	expect(roll(newTable('chest'))).toEqual([]);
});

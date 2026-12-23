import { expect, it } from 'vitest';
import { criterionFor, freeName, needOf, thingOf, TRIGGERS, withCriteria, withNeed } from './advancement';

it('writes and reads what a criterion is about in every version', () => {
	for (const format of [6, 9, 12, 15, 41, 48, 71, 94, 107, 121])
		for (const [name, { thing }] of Object.entries(TRIGGERS)) {
			expect(thingOf(criterionFor(name, '', format))).toBe('any');
			if (thing) expect([format, name, thingOf(criterionFor(name, 'some_thing', format))]).toEqual([format, name, 'minecraft:some_thing']);
		}
	expect(thingOf(criterionFor('inventory_changed', '#planks', 9))).toBe('#minecraft:planks');
	expect(criterionFor('player_killed_entity', 'zombie', 121)).toEqual({ trigger: 'minecraft:player_killed_entity', conditions: { entity: { type: 'minecraft:entity_properties', entity: 'this', predicate: { 'minecraft:entity_type': 'minecraft:zombie' } } } });
	expect(criterionFor('placed_block', 'wheat', 48).conditions).toEqual({ location: [{ condition: 'minecraft:block_state_property', block: 'minecraft:wheat' }] });
});
it('leaves what it cannot show', () => {
	expect(thingOf({ trigger: 'minecraft:inventory_changed', conditions: { items: [{ items: 'a', count: 2 }] } })).toBeUndefined();
	expect(thingOf({ trigger: 'minecraft:inventory_changed', conditions: { items: [{ items: ['a', 'b'] }] } })).toBeUndefined();
	expect(thingOf({ trigger: 'minecraft:player_killed_entity', conditions: { entity: { type: 'minecraft:entity_properties', entity: 'this', predicate: { 'minecraft:entity_type': 'a', 'minecraft:distance': {} } } } })).toBeUndefined();
});
it('keeps what is needed in step', () => {
	const c = { trigger: 'minecraft:tick' };
	const json = { criteria: { a: c, b: c } };
	expect(needOf(json)).toBe('all');
	expect(withNeed(json, 'any').requirements).toEqual([['a', 'b']]);
	expect(withCriteria(withNeed(json, 'any'), [['a', c], ['b', c], ['d', c]]).requirements).toEqual([['a', 'b', 'd']]);
	const other = { criteria: { a: c, b: c, d: c }, requirements: [['a', 'b'], ['d']] };
	expect(needOf(other)).toBe('other');
	expect(withCriteria(other, [['x', c], ['b', c], ['e', c]], { a: 'x' }).requirements).toEqual([['x', 'b'], ['e']]);
	expect(freeName(json, 'minecraft:a')).toBe('a_2');
});

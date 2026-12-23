import { expect, it } from 'vitest';
import { expectedAfter, usagesOf, wordsIn } from './commands';

const after = (line: string) =>
	expectedAfter(wordsIn(line).map((w) => w.text))
		.flatMap((e) => ('words' in e ? e.words : `<${e.kind}${e.index ? e.index : ''}>`))
		.sort()
		.join(' ');

it('splits a line into words', () => {
	expect(wordsIn('give @a[name="a b", tag=!x] stone{a: "}"} 1').map((w) => w.text)).toEqual(['give', '@a[name="a b", tag=!x]', 'stone{a: "}"}', '1']);
	expect(wordsIn('  a ')).toEqual([{ text: 'a', from: 2, to: 3 }]);
});
it('knows what comes next', () => {
	expect(after('')).toBe('<command>');
	expect(after('give')).toBe('<target>');
	expect(after('give @s stone')).toBe('<number>');
	expect(after('setblock ~ ~')).toBe('<pos2>');
	expect(after('setblock ~ ~1 ^-0.5')).toBe('<block>');
	expect(after('time set')).toBe('<time> day midnight night noon');
	expect(after('execute as @a at @s if score @s a')).toBe('< <= = > >= matches');
	expect(after('execute as @a')).toContain('run');
	expect(after('execute facing')).toBe('<pos> entity');
	expect(after('execute if entity @s run')).toBe('<command>');
	expect(after('execute if entity @s run tp @s')).toBe('<pos> <target>');
	expect(after('return run say')).toBe('<rest>');
	expect(after('say a b c')).toBe('<rest>');
	expect(after('nothing')).toBe('');
	expect(after('scoreboard players operation a b')).toBe('%= *= += -= /= < = > ><');
});
it('shows how commands are written', () => {
	expect(usagesOf('tp')).toContain('tp <target> <pos> [<rotation>]');
	expect(usagesOf('give')).toEqual(['give <target> <item> [<count>]']);
});

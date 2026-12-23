import { describe, expect, it } from 'vitest';
import { json, jsonLines } from './json';
import { Digits, find, pathText, toPlain, typedValue, type Action, type Format } from './node';
import { toml } from './toml';
import { yaml } from './yaml';

const change = (format: Format, text: string, path: (string | number)[], action: (node: NonNullable<ReturnType<typeof find>>) => Action) => {
	const node = find(format.parse(text), path);
	if (!node) throw new Error(`no ${path.join('.')}`);
	return format.apply(text, action(node));
};
const set = (value: Extract<Action, { do: 'set' }>['value']) => (node: Extract<Action, { do: 'set' }>['node']): Action => ({ do: 'set', node, value });
const remove = (node: Extract<Action, { do: 'remove' }>['node']): Action => ({ do: 'remove', node });
const add = (value: Extract<Action, { do: 'add' }>['value'], key?: string) => (parent: Extract<Action, { do: 'add' }>['parent']): Action => ({ do: 'add', parent, value, key });

describe('JSON', () => {
	const TEXT = '{\n  // who\n  "name": "Ann", /* x */\n  "big": 12345678901234567890,\n  "list": [1, 2, 3],\n  "in": {\n    "a": true,\n  },\n}\n';
	it('reads comments, loose commas and long numbers', () => {
		const root = json.parse(TEXT);
		expect(toPlain(root)).toEqual({ name: 'Ann', big: 12345678901234567890, list: [1, 2, 3], in: { a: true } });
		expect(find(root, ['big'])!.value).toBe('12345678901234567890');
		expect(pathText(find(json.parse('{"a b":[{"c":1}]}'), ['a b', 0, 'c'])!)).toBe('["a b"][0].c');
	});
	it('says where a mistake is', () => {
		for (const [bad, at] of [['{"a" 1}', 5], ['[1 2]', 3], ['{"a":', 5], ['"x', 0], ['[1] 2', 4]] as const) {
			try {
				json.parse(bad);
				expect.unreachable(bad);
			} catch (e) {
				expect((e as { at: number }).at, bad).toBe(at);
			}
		}
	});
	it('changes only what is asked', () => {
		expect(change(json, TEXT, ['name'], set('B"'))).toBe(TEXT.replace('"Ann"', '"B\\""'));
		expect(change(json, TEXT, ['big'], set(new Digits('1.50')))).toBe(TEXT.replace('12345678901234567890', '1.50'));
		expect(change(json, TEXT, ['name'], (node) => ({ do: 'rename', node, key: 'who' }))).toBe(TEXT.replace('"name"', '"who"'));
		expect(change(json, TEXT, ['list', 2], remove)).toBe(TEXT.replace(', 3', ''));
		expect(change(json, TEXT, ['list', 0], remove)).toBe(TEXT.replace('1, ', ''));
		expect(change(json, TEXT, ['list'], add(4))).toBe(TEXT.replace(', 3', ', 3, 4'));
	});
	it('adds in the style of the file', () => {
		expect(toPlain(json.parse(change(json, TEXT, ['in'], add({ x: [] }, 'b'))))).toMatchObject({ in: { a: true, b: { x: [] } } });
		expect(change(json, '{\n\t"a": {}\n}', ['a'], add(1, 'b'))).toBe('{\n\t"a": {\n\t\t"b": 1\n\t}\n}');
		expect(change(json, '{"a":[]}', ['a'], add('x'))).toBe('{"a":["x"]}');
		expect(change(json, '{\n  "a": 1\n}', ['a'], remove)).toBe('{}');
		expect(change(json, '[1,2]', [0], (node) => ({ do: 'duplicate', node }))).toBe('[1, 1,2]');
	});
	it('reads one value a line', () => {
		const text = '{"a":1}\n\n{"a":2}\n';
		expect(toPlain(jsonLines.parse(text))).toEqual([{ a: 1 }, { a: 2 }]);
		expect(change(jsonLines, text, [1], remove)).toBe('{"a":1}\n\n');
		expect(change(jsonLines, text, [], add({ a: 3 }))).toBe(`${text}{"a":3}\n`);
		expect(change(jsonLines, text, [0], add([1], 'b'))).toBe('{"a":1, "b": [1]}\n\n{"a":2}\n');
	});
});

describe('YAML', () => {
	const TEXT = '# top\nname: Ann # who\nport: 0x1F\nitems:\n  - a\n  - "b"\nflow: {x: 1}\nlong: |\n  one\n  two\n1: num\n';
	it('reads', () => {
		expect(toPlain(yaml.parse(TEXT))).toEqual({ name: 'Ann', port: 31, items: ['a', 'b'], flow: { x: 1 }, long: 'one\ntwo\n', '1': 'num' });
		expect(toPlain(yaml.parse('a: 1\n---\nb: 2\n'))).toEqual([{ a: 1 }, { b: 2 }]);
		expect(() => yaml.parse('a: [1')).toThrow();
	});
	it('changes values in place', () => {
		expect(change(yaml, TEXT, ['name'], set('true'))).toBe(TEXT.replace('Ann', '"true"'));
		expect(change(yaml, TEXT, ['items', 1], set('c'))).toBe(TEXT.replace('"b"', '"c"'));
		expect(toPlain(yaml.parse(change(yaml, TEXT, ['flow', 'x'], set('a, b'))))).toMatchObject({ flow: { x: 'a, b' } });
	});
	it('keeps comments in larger changes', () => {
		const added = change(yaml, TEXT, ['items'], add('c'));
		expect(added).toContain('# top\nname: Ann # who');
		expect(added).toContain('  - "b"\n  - c\n');
		expect(change(yaml, TEXT, ['1'], remove)).not.toContain('num');
		expect(toPlain(yaml.parse(change(yaml, TEXT, ['long'], set('x\ny'))))).toMatchObject({ long: 'x\ny' });
		expect(change(yaml, 'a:\n- 1\n', ['a'], add(2))).toBe('a:\n- 1\n- 2\n');
	});
});

describe('TOML', () => {
	const TEXT = `# top
title = "Ex" # t

[owner]
name = 'Tom'
born = 1979-05-27T07:32:00Z

[servers.alpha]
ip = "10.0.0.1"
ports = [ 8_000, 0x10 ]

# first
[[fruit]]
name = "apple"
[fruit.look]
red.dark = true

[[fruit]]
name = "pear"
`;
	it('reads', () => {
		expect(toPlain(toml.parse(TEXT))).toEqual({ title: 'Ex', owner: { name: 'Tom', born: '1979-05-27T07:32:00Z' }, servers: { alpha: { ip: '10.0.0.1', ports: [8000, 16] } }, fruit: [{ name: 'apple', look: { red: { dark: true } } }, { name: 'pear' }] });
		expect(toPlain(toml.parse('a = """\nx\\\n   y""""\nb = {c.d = 1}\n"e f" = -1.5e3'))).toEqual({ a: 'xy"', b: { c: { d: 1 } }, 'e f': -1500 });
		for (const bad of ['a = 1\na = 2', 'a = ', 'a = 1 b = 2', '[a]\n[a]', 'a = [1', 'a = 1\n[a]']) expect(() => toml.parse(bad), bad).toThrow();
	});
	it('changes values', () => {
		expect(change(toml, TEXT, ['title'], set('New'))).toBe(TEXT.replace('"Ex"', '"New"'));
		expect(change(toml, TEXT, ['servers', 'alpha', 'ports'], add(9))).toBe(TEXT.replace('0x10', '0x10, 9'));
		expect(change(toml, TEXT, ['owner', 'name'], remove)).toBe(TEXT.replace("name = 'Tom'\n", ''));
		expect(change(toml, TEXT, ['owner'], add(true, 'a b'))).toBe(TEXT.replace('00Z\n', '00Z\n"a b" = true\n'));
		expect(change(toml, TEXT, [], add(1, 'n'))).toBe(TEXT.replace('# t\n', '# t\nn = 1\n'));
	});
	it('changes tables', () => {
		expect(toPlain(toml.parse(change(toml, TEXT, ['fruit', 0], remove)))).toMatchObject({ fruit: [{ name: 'pear' }] });
		expect(change(toml, TEXT, ['fruit', 0], remove)).not.toContain('# first');
		expect(toPlain(toml.parse(change(toml, TEXT, ['fruit'], add({ name: 'fig' }))))).toMatchObject({ fruit: [{}, {}, { name: 'fig' }] });
		expect(toPlain(toml.parse(change(toml, TEXT, ['servers'], add({}, 'beta'))))).toMatchObject({ servers: { alpha: {}, beta: {} } });
		expect(toPlain(toml.parse(change(toml, TEXT, ['fruit', 0], (node) => ({ do: 'duplicate', node }))))).toMatchObject({ fruit: [{ name: 'apple' }, { name: 'apple', look: {} }, { name: 'pear' }] });
	});
});

it('typed text keeps its kind', () => {
	expect(typedValue('string', '12')).toBe('12');
	expect(typedValue('number', '12.0')).toEqual(new Digits('12.0'));
	expect(typedValue('number', 'x')).toBe('x');
	expect(typedValue('null', 'false')).toBe(false);
});

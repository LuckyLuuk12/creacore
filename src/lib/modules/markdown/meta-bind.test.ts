import { describe, expect, it } from 'vitest';
import {
	buttonsIn,
	display,
	evaluate,
	getPath,
	options,
	parseBindTarget,
	parseButton,
	parseDeclaration,
	setFrontmatterValue,
	setPath
} from './meta-bind';

describe('Meta Bind', () => {
	it('parses inputs with arguments and bind targets', () => {
		const slider = parseDeclaration('INPUT[slider(minValue(1), maxValue(10), stepSize(0.5), addLabels):rating]');
		expect(slider).toMatchObject({ kind: 'input', type: 'slider', target: { storage: 'frontmatter', path: ['rating'] } });
		expect(slider.kind === 'input' && slider.args).toEqual([
			{ name: 'minValue', values: ['1'] },
			{ name: 'maxValue', values: ['10'] },
			{ name: 'stepSize', values: ['0.5'] },
			{ name: 'addLabels', values: [] }
		]);
		const select = parseDeclaration("INPUT[inlineSelect(option(1, low), option(2, 'high, very')):level]");
		expect(select.kind === 'input' && options(select.args)).toEqual([
			{ value: 1, label: 'low' },
			{ value: 2, label: 'high, very' }
		]);
		expect(parseDeclaration('INPUT[toggle:done]')).toMatchObject({ type: 'toggle', args: [] });
		expect(parseDeclaration('INPUT[toggle]')).toMatchObject({ type: 'toggle', target: undefined });
		expect(parseDeclaration('INPUT[text').kind).toBe('error');
	});

	it('reads targets in other notes, memory and nested properties', () => {
		expect(parseBindTarget('Daily/2024-01-01#mood')).toMatchObject({ file: 'Daily/2024-01-01', path: ['mood'] });
		expect(parseBindTarget('memory^draft')).toMatchObject({ storage: 'memory', path: ['draft'] });
		expect(parseBindTarget('globalMemory^ui.theme')).toMatchObject({ storage: 'globalMemory', path: ['ui', 'theme'] });
		expect(parseBindTarget('stats.hp[2]["full name"]').path).toEqual(['stats', 'hp', 2, 'full name']);
	});

	it('parses views with references and types', () => {
		expect(parseDeclaration('VIEW[{a} * 2 + {b.c}]')).toMatchObject({
			kind: 'view',
			viewType: 'math',
			parts: [{ path: ['a'] }, ' * 2 + ', { path: ['b', 'c'] }]
		});
		expect(parseDeclaration('VIEW[Hi {name}!][text(renderMarkdown)]')).toMatchObject({ viewType: 'text', args: [{ name: 'renderMarkdown' }] });
		expect(parseDeclaration('BUTTON[one, two]')).toEqual({ kind: 'button', ids: ['one', 'two'] });
	});

	it('evaluates math without running code', () => {
		expect(evaluate('1 + 2 * 3')).toBe(7);
		expect(evaluate('(1 + 2) * 3 ^ 2')).toBe(27);
		expect(evaluate('round(x / 3, 2)', { x: 10 })).toBe(3.33);
		expect(evaluate('max(a, b) - -1', { a: '4', b: 2 })).toBe(5);
		expect(evaluate('a > 3 && a < 10', { a: 5 })).toBe(1);
		expect(() => evaluate('alert(1)')).toThrow();
		expect(() => evaluate('x', { x: 'word' })).toThrow();
		expect(display([1, 2.5, 'x'])).toBe('1, 2.5, x');
	});

	it('writes front matter and keeps comments and order', () => {
		const note = '---\n# mood of the day\nmood: ok\ncount: 1\n---\n# Body\n';
		expect(setFrontmatterValue(note, ['count'], 2)).toBe('---\n# mood of the day\nmood: ok\ncount: 2\n---\n# Body\n');
		expect(setFrontmatterValue(note, ['stats', 'hp'], 5)).toContain('stats:\n  hp: 5\n---');
		expect(setFrontmatterValue('# Just text\n', ['done'], true)).toBe('---\ndone: true\n---\n# Just text\n');
		expect(setFrontmatterValue('---\r\na: 1\r\n---\r\nx', ['a'], 3)).toBe('---\r\na: 3\r\n---\r\nx');
		expect(setFrontmatterValue(note, ['mood'], undefined)).not.toContain('mood');
		expect(() => setFrontmatterValue('---\na: [\n---\n', ['a'], 1)).toThrow();
		expect(getPath({ a: { b: [1, 2] } }, ['a', 'b', 1])).toBe(2);
		expect(setPath({ a: 1 }, ['b', 0], 'x')).toEqual({ a: 1, b: ['x'] });
	});

	it('reads buttons and finds the ones with ids', () => {
		const button = parseButton('label: Add\nstyle: primary\nactions:\n  - type: updateMetadata\n    bindTarget: count\n    evaluate: true\n    value: x + 1');
		expect(button).toMatchObject({ label: 'Add', style: 'primary', actions: [{ type: 'updateMetadata', bindTarget: 'count', evaluate: true }] });
		const note = 'text\n```meta-bind-button\nlabel: A\nid: a\nhidden: true\n```\n```meta-bind-button\nlabel: B\n```';
		expect([...buttonsIn(note).keys()]).toEqual(['a']);
	});
});

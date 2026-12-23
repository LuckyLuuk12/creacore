import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseKept, writeKept } from '#lib/core/xml/xml.ts';
import { DrawioDiagram, EMPTY_DRAWIO, withStyle } from './drawio-edit';
import { itemAt, resized, turned, type Diagram } from './edit';
import { ExcalidrawDiagram } from './excalidraw-edit';
import type { Element, Scene } from './excalidraw';

const MODEL = `<mxGraphModel grid="1"><root><mxCell id="0"/><!-- keep --><mxCell id="1" parent="0"/>
  <mxCell id="a" value="A &amp;lt; B" style="rounded=1;html=1;" vertex="1" parent="1"><mxGeometry x="10" y="20" width="100" height="40" as="geometry"/></mxCell>
  <UserObject label="Two" id="b" note='x'><mxCell style="ellipse;html=1;fillColor=none;" vertex="1" parent="1"><mxGeometry x="210" y="120" width="100" height="40" as="geometry"/></mxCell></UserObject>
  <mxCell id="box" style="swimlane;" vertex="1" parent="1"><mxGeometry x="400" y="0" width="200" height="200" as="geometry"/></mxCell>
  <mxCell id="in" value="plain&#10;two" vertex="1" parent="box"><mxGeometry x="20" y="40" width="50" height="50" as="geometry"/></mxCell>
  <mxCell id="e" style="edgeStyle=orthogonalEdgeStyle;exitX=1;exitY=0.5;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"><Array as="points"><mxPoint x="260" y="40"/></Array></mxGeometry></mxCell>
</root></mxGraphModel>`;
const FILE = `<?xml version="1.0"?>\n<mxfile a='1'>\n  <diagram name="One">${MODEL}</diagram>\n</mxfile>\n`;
const item = (d: Diagram, id: string) => d.draw().items.find((i) => i.id === id)!;
const place = (d: Diagram, id: string) => (({ x, y, width, height }) => [x, y, width, height])(item(d, id));

describe('xml that is kept', () => {
	it('is written as it was', () => {
		for (const text of [FILE, MODEL, EMPTY_DRAWIO, '<a>x<b/>y<![CDATA[<]]></a><!-- z -->']) expect(writeKept(parseKept(text))).toBe(text);
	});
});

describe('draw.io files', () => {
	it('change only where something changed', async () => {
		const d = await DrawioDiagram.open(FILE);
		expect(d.toString()).toBe(FILE);
		const moved = d.clone();
		moved.move(['a'], 5, -10);
		expect(d.toString()).toBe(FILE);
		expect(moved.toString()).toBe(FILE.replace('x="10" y="20"', 'x="15" y="10"'));
	});
	it('move with what belongs together', async () => {
		const d = await DrawioDiagram.open(MODEL);
		d.move(['a', 'b'], 10, 10);
		expect(item(d, 'e').bends).toEqual([{ x: 270, y: 50 }]);
		d.move(['box', 'in'], 0, 5);
		expect([place(d, 'box'), place(d, 'in')]).toEqual([[400, 5, 200, 200], [420, 45, 50, 50]]);
		d.resize('in', { x: 430, y: 50, width: 60, height: 30 });
		expect(place(d, 'in')).toEqual([430, 50, 60, 30]);
		expect(d.toString()).toContain('x="30" y="45" width="60" height="30"');
	});
	it('take text and looks', async () => {
		const d = await DrawioDiagram.open(MODEL);
		expect([item(d, 'a').text, item(d, 'b').text, item(d, 'in').text]).toEqual(['A < B', 'Two', 'plain\ntwo']);
		for (const id of ['a', 'b', 'in']) d.setText(id, 'x < "y"\n& z');
		expect(['a', 'b', 'in'].map((id) => item(d, id).text)).toEqual(Array(3).fill('x < "y"\n& z'));
		d.setLook(['b', 'e'], { fill: '#ff0000', dash: 'dotted', end: 'diamond', start: 'arrow', width: 3 });
		expect(item(d, 'b').look).toMatchObject({ fill: '#ff0000', dash: 'dotted', width: 3 });
		expect(item(d, 'e').look).toMatchObject({ start: 'arrow', end: 'diamond' });
		expect(withStyle('ellipse;a=1;b=2;c=3', { b: undefined, a: '9', z: '0' })).toBe('ellipse;a=9;c=3;z=0;');
	});
	it('get shapes and lines, and lose them', async () => {
		const d = await DrawioDiagram.open('');
		const [a, b] = [d.add('rectangle', { x: 100, y: 100 }), d.add('cylinder', { x: 400, y: 103 })];
		const line = d.connect({ id: a, point: { x: 0, y: 0 } }, { id: b, point: { x: 0, y: 0 } });
		expect(place(d, a)).toEqual([40, 70, 120, 60]);
		expect(item(d, line).way!.at(0)).toEqual({ x: 160, y: 100 });
		d.setEnd(line, 'end', { point: { x: 300, y: 300 } });
		expect(item(d, line).way!.at(-1)).toEqual({ x: 300, y: 300 });
		d.setBends(line, [{ x: 200, y: 150 }]);
		expect(item(d, line).bends).toEqual([{ x: 200, y: 150 }]);
		expect((await DrawioDiagram.open(d.toString())).draw()).toEqual(d.draw());
		d.order([a], 'front');
		expect(d.draw().items.at(-1)!.id).toBe(a);
		d.order([a], 'back');
		expect(d.draw().items[0]!.id).toBe(a);
		d.remove([a]);
		expect(d.draw().items.map((i) => i.id)).toEqual([b]);
	});
	it('copy, also out of a container', async () => {
		const d = await DrawioDiagram.open(MODEL);
		const [copy] = d.paste(d.copy(['in']), 10, 10);
		expect(place(d, copy!)).toEqual([430, 50, 50, 50]);
		const three = d.paste(d.copy(['a', 'b', 'e']), 0, 300);
		expect(three).toHaveLength(3);
		expect(item(d, three[2]!).way!.map((p) => p.y - 300)).toEqual(item(d, 'e').way!.map((p) => p.y));
		const loose = d.paste(d.copy(['e']), 0, 0)[0]!;
		expect(item(d, loose).way!.at(-1)).toEqual(item(d, 'e').way!.at(-1));
		const box = d.paste(d.copy(['box']), 100, 0)[0]!;
		expect(d.draw().items.filter((i) => i.x >= 500 && i.id !== box)).toHaveLength(1);
	});
	it('open packed pages, and keep those that did not change', async () => {
		const packed = deflateRawSync(Buffer.from(encodeURIComponent(MODEL))).toString('base64');
		const file = `<mxfile><diagram name="One">${packed}</diagram><diagram name="Two">${packed}</diagram></mxfile>`;
		const d = await DrawioDiagram.open(file);
		expect(d.toString()).toBe(file);
		d.page = 1;
		d.move(['a'], 1, 1);
		expect(d.toString()).toContain(`<diagram name="One">${packed}</diagram><diagram name="Two"><mxGraphModel`);
		expect((await DrawioDiagram.open(d.toString())).pages).toEqual(['One', 'Two']);
		d.addPage('Three');
		d.renamePage('3 & 4');
		expect([d.page, d.draw().items]).toEqual([2, []]);
		d.page = 0;
		d.removePage();
		expect((await DrawioDiagram.open(d.toString())).pages).toEqual(['Two', '3 & 4']);
	});
});

describe('Excalidraw files', () => {
	const elements = (d: Diagram) => (JSON.parse(d.toString()) as Scene).elements!;
	const get = (d: Diagram, id: string) => elements(d).find((e) => e.id === id)!;
	it('keep what is not known', async () => {
		const text = JSON.stringify({ type: 'excalidraw', more: 1, elements: [{ id: 'r', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, customData: { a: 1 } }] }, null, 2);
		const d = await ExcalidrawDiagram.open(text);
		expect(d.toString()).toBe(text);
		const next = d.clone();
		next.move(['r'], 5, 5);
		expect(d.toString()).toBe(text);
		expect(get(next, 'r')).toMatchObject({ x: 5, y: 5, customData: { a: 1 }, version: 2 });
	});
	it('arrows follow their shapes', async () => {
		const d = await ExcalidrawDiagram.open('');
		const [a, b] = [d.add('rectangle', { x: 100, y: 100 }), d.add('ellipse', { x: 500, y: 100 })];
		const arrow = d.connect({ id: a, point: { x: 1, y: 1 } }, { id: b, point: { x: 2, y: 2 } });
		expect(item(d, arrow).way).toEqual([{ x: 185, y: 100 }, { x: 415, y: 100 }]);
		expect([get(d, a).boundElements, get(d, b).boundElements]).toEqual([[{ id: arrow, type: 'arrow' }], [{ id: arrow, type: 'arrow' }]]);
		d.setText(arrow, 'yes');
		d.move([b], 0, 400);
		const way = item(d, arrow).way!;
		expect(way[0]!.y).toBeGreaterThan(140);
		expect(way[1]!.y).toBeLessThan(500);
		const label = elements(d).find((e) => e.type === 'text')!;
		expect(label.y + label.height / 2).toBeCloseTo((way[0]!.y + way[1]!.y) / 2, 1);
		d.move([a, b], 10, 10);
		expect(item(d, arrow).way![0]!.x).toBeCloseTo(way[0]!.x + 10, 2);
		const copies = d.paste(d.copy([a, b]), 1000, 0);
		expect(copies).toHaveLength(3);
		const other = elements(d).find((e) => e.type === 'arrow' && e.id !== arrow)!;
		expect(copies).toContain(other.startBinding!.elementId);
		d.remove([a]);
		expect(get(d, arrow).startBinding).toBeNull();
		d.move([arrow], 50, 0);
		expect([get(d, arrow).endBinding, get(d, b).boundElements]).toEqual([null, []]);
	});
	it('take text, looks and drawings by hand', async () => {
		const d = await ExcalidrawDiagram.open('');
		const a = d.add('rectangle', { x: 100, y: 100 });
		d.setText(a, 'A long text that needs more than one line to fit');
		const label = elements(d).find((e): e is Element => e.type === 'text')!;
		expect(label.text!.split('\n').length).toBeGreaterThan(2);
		expect(item(d, a).text).toBe(label.originalText);
		expect(d.draw().items).toHaveLength(1);
		d.setLook([a], { fill: '#ffc9c9', stroke: 'none', ink: '#ff0000', dash: 'dashed' });
		expect(item(d, a).look).toMatchObject({ fill: '#ffc9c9', stroke: 'none', ink: '#ff0000', dash: 'dashed' });
		d.setText(a, '');
		expect(get(d, a).boundElements).toEqual([]);
		const pen = d.addPen([{ x: 5, y: 5 }, { x: 15, y: 25 }]);
		d.resize(pen, { x: 0, y: 0, width: 20, height: 40 });
		expect(item(d, pen).way).toEqual([{ x: 0, y: 0 }, { x: 20, y: 40 }]);
		d.order([pen], 'back');
		expect(elements(d)[0]!.id).toBe(pen);
	});
});

describe('the editor', () => {
	const base = { kind: 'shape' as const, angle: 0, solid: true, resizable: true, locked: false, look: {} };
	it('finds what is at a point', () => {
		const items = [{ ...base, id: 'small', x: 10, y: 10, width: 10, height: 10 }, { ...base, id: 'frame', solid: false, x: 0, y: 0, width: 100, height: 100 }, { ...base, id: 'line', kind: 'line' as const, solid: false, x: 0, y: 0, width: 100, height: 100, way: [{ x: 0, y: 0 }, { x: 100, y: 100 }] }];
		const at = (x: number, y: number) => itemAt(items, { x, y }, 2)?.id;
		expect([at(12, 18), at(50, 51), at(80, 40), at(99, 40), at(120, 40)]).toEqual(['small', 'line', 'frame', 'frame', undefined]);
	});
	it('keeps the other side still when resizing', () => {
		expect(resized({ x: 0, y: 0, width: 10, height: 10 }, 0, 'se', { x: 30, y: 20 }, true)).toEqual({ x: 0, y: 0, width: 30, height: 30 });
		const box = { x: 0, y: 0, width: 40, height: 20 };
		const next = resized(box, 90, 'e', { x: 20, y: 60 }, false);
		const left = (b: typeof box) => turned({ x: b.x, y: b.y + b.height / 2 }, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, 90);
		expect(left(next).x).toBeCloseTo(left(box).x);
		expect(left(next).y).toBeCloseTo(left(box).y);
		expect(next.width).toBeCloseTo(70);
	});
});

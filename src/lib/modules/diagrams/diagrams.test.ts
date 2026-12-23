import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { findAll, parseXml } from '#lib/core/xml/xml.ts';
import { labelLines, pageSvg, readPages } from './drawio';
import { excalidrawSvg } from './excalidraw';

const MODEL = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="a" value="Start &lt;b&gt;here&lt;/b&gt;" style="rounded=1;html=1;fillColor=#dae8fc;strokeColor=red&quot;onload=x;" vertex="1" parent="1"><mxGeometry x="10" y="20" width="100" height="40" as="geometry"/></mxCell>
<mxCell id="b" style="ellipse;html=1;" vertex="1" parent="1"><mxGeometry x="210" y="120" width="100" height="40" as="geometry"/></mxCell>
<mxCell id="e" value="yes" style="edgeStyle=orthogonalEdgeStyle;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel>`;

describe('xml', () => {
	it('reads elements, attributes and text', () => {
		const root = parseXml('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "y">]><a b="1 &amp; 2"><!-- c --><d>t&#65;</d><n:d/><![CDATA[<raw>]]></a>');
		expect(root.attributes.b).toBe('1 & 2');
		expect(root.text).toBe('<raw>');
		expect(findAll(root, 'd').map((d) => d.text)).toEqual(['tA', '']);
	});
	it('refuses what is broken', () => {
		for (const bad of ['', '<a>', '<a></b>', '<a b=1/>', 'x < y']) expect(() => parseXml(bad), bad).toThrow();
	});
});

describe('draw.io', () => {
	it('draws shapes and lines', async () => {
		const [page] = await readPages(MODEL);
		const svg = pageSvg(page!);
		expect(svg).toContain('<rect x="10" y="20" width="100" height="40" rx="6" fill="#dae8fc" stroke="#000000"');
		expect(svg).not.toContain('onload');
		expect(svg).toContain('Start here');
		expect(svg).toContain('<ellipse cx="260" cy="140"');
		expect(svg).toMatch(/<path d="M\d+ \d+(L\d+ \d+)+" fill="none"/);
		expect(() => parseXml(svg)).not.toThrow();
	});
	it('reads compressed pages', async () => {
		const packed = deflateRawSync(Buffer.from(encodeURIComponent(MODEL))).toString('base64');
		const pages = await readPages(`<mxfile><diagram name="One">${packed}</diagram><diagram id="x">${MODEL}</diagram></mxfile>`);
		expect(pages.map((p) => p.name)).toEqual(['One', 'Page 2']);
		expect(pageSvg(pages[0]!)).toBe(pageSvg(pages[1]!));
	});
	it('turns labels into lines', () => {
		expect(labelLines('<div>a&nbsp;b</div><div>c<br>d</div>', true)).toBe('a b\nc\nd');
		expect(labelLines('a < b', false)).toBe('a < b');
	});
});

describe('excalidraw', () => {
	it('draws its elements', () => {
		const svg = excalidrawSvg({
			elements: [
				{ id: '1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50, backgroundColor: '#ffc9c9', fillStyle: 'hachure', strokeColor: '#1e1e1e' },
				{ id: '2', type: 'arrow', x: 100, y: 25, width: 50, height: 0, points: [[0, 0], [50, 0]] },
				{ id: '3', type: 'text', x: 10, y: 10, width: 50, height: 25, text: 'a <b>', angle: 1 },
				{ id: '4', type: 'ellipse', x: 0, y: 0, width: 10, height: 10, isDeleted: true },
				{ id: '5', type: 'image', x: 0, y: 0, width: 10, height: 10, fileId: 'f' }
			],
			files: { f: { dataURL: 'https://example.com/x.png' } }
		});
		expect(svg).toContain('width="190"');
		expect(svg).toContain('url(#lines-ffc9c9)');
		expect(svg).toContain('a &lt;b&gt;');
		expect(svg).not.toContain('ellipse');
		expect(svg).not.toContain('example.com');
		expect(() => parseXml(svg)).not.toThrow();
	});
});

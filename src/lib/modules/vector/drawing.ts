import DOMPurify from 'dompurify';
import { followsBox } from './gradients';
import { applyTo, fromNodes, IDENTITY, multiply, parsePath, parseTransform, short, toNodes, transformPath, writePath, writeTransform, type Box, type Matrix, type Point, type Subpath } from './path';

export const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const INKSCAPE = 'http://www.inkscape.org/namespaces/inkscape';

/** What can be selected and changed. */
const OBJECTS = new Set(['g', 'a', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'image', 'use', 'svg', 'switch']);
export const isObject = (el: Element): boolean => OBJECTS.has(el.localName);
export const isGroup = (el: Element): boolean => el.localName === 'g' || el.localName === 'a' || el.localName === 'switch';
export const objectsIn = (el: Element): Element[] => [...el.children].filter(isObject);

export interface Source {
	document: XMLDocument;
	root: Element;
	/** What stands before and after the drawing (an XML declaration, comments). */
	head: string;
	tail: string;
}

export function readDrawing(text: string): Source {
	const document = new DOMParser().parseFromString(text, 'image/svg+xml');
	const problem = document.querySelector('parsererror');
	const root = document.documentElement;
	if (problem) throw new Error(problem.textContent?.match(/error on line .*/i)?.[0] ?? 'This is not a valid SVG file');
	if (root.localName !== 'svg') throw new Error('This file has no <svg> element');
	const from = text.search(/<(?:[\w.-]+:)?svg[\s>/]/);
	const to = text.lastIndexOf('>', text.length);
	const end = Math.max(text.lastIndexOf('</svg>') + 6, 0) || to + 1;
	return { document, root, head: from > 0 ? text.slice(0, from) : '', tail: text.slice(end) };
}

export const writeDrawing = (s: Source): string => s.head + new XMLSerializer().serializeToString(s.root) + s.tail;

/** The part of the drawing plane that is the page. */
export function pageOf(root: Element): Box {
	const view = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
	if (view?.length === 4 && view.every(Number.isFinite) && view[2]! > 0 && view[3]! > 0) return { x: view[0]!, y: view[1]!, width: view[2]!, height: view[3]! };
	const size = (name: string, otherwise: number) => {
		const m = /^\s*([\d.]+)\s*(px|pt|pc|mm|cm|in)?\s*$/.exec(root.getAttribute(name) ?? '');
		const unit = { px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
		return m && Number(m[1]) > 0 ? Number(m[1]) * unit[(m[2] as 'px' | undefined) ?? 'px'] : otherwise;
	};
	return { x: 0, y: 0, width: size('width', 300), height: size('height', 150) };
}

export function setPage(root: Element, page: Box): void {
	const before = pageOf(root);
	root.setAttribute('viewBox', [page.x, page.y, page.width, page.height].map((n) => short(n)).join(' '));
	// The size it is shown at keeps its scale; without one it stays without.
	for (const side of ['width', 'height'] as const) {
		const m = /^\s*([\d.]+)\s*([a-z]*)\s*$/.exec(root.getAttribute(side) ?? '');
		if (m) root.setAttribute(side, short((Number(m[1]) * page[side]) / before[side]) + m[2]);
	}
}

/** Marks the elements of what is shown with their place in the source. */
export const MARK = 'data-cc-i';

/**
 * The drawing as it can be shown in the app: without scripts, and without
 * anything that is fetched from elsewhere.
 */
export function safeDrawing(source: Source): { svg: SVGSVGElement; elements: Element[] } | undefined {
	const copy = source.root.cloneNode(true) as Element;
	const elements = [source.root, ...source.root.querySelectorAll('*')];
	[copy, ...copy.querySelectorAll('*')].forEach((el, i) => el.setAttribute(MARK, String(i)));
	const fragment = DOMPurify.sanitize(new XMLSerializer().serializeToString(copy), {
		USE_PROFILES: { svg: true, svgFilters: true },
		ADD_TAGS: ['use'],
		RETURN_DOM_FRAGMENT: true
	});
	const svg = fragment?.querySelector('svg');
	if (!svg) return undefined;
	const local = (css: string) => css.replace(/@import[^;]*(;|$)/gi, '').replace(/url\(\s*(['"]?)(?!['"]?(?:#|data:))[^)]*\)/gi, 'none');
	for (const el of [svg, ...svg.querySelectorAll('*')]) {
		for (const name of ['href', 'xlink:href']) {
			const href = el.getAttribute(name);
			if (href && !href.startsWith('#') && !(el.localName === 'image' && href.startsWith('data:image/'))) el.removeAttribute(name);
		}
		for (const attribute of [...el.attributes]) if (/url\(/i.test(attribute.value)) el.setAttribute(attribute.name, local(attribute.value));
		if (el.localName === 'style') el.textContent = local(el.textContent ?? '');
		// Animations would move what is being edited.
		if (el.localName.startsWith('animate') || el.localName === 'set') el.remove();
	}
	return { svg: svg as unknown as SVGSVGElement, elements };
}

// ---- names --------------------------------------------------------------------

const NAMES: Record<string, string> = { g: 'Group', a: 'Link', path: 'Path', rect: 'Rectangle', circle: 'Circle', ellipse: 'Ellipse', line: 'Line', polyline: 'Line', polygon: 'Polygon', text: 'Text', image: 'Picture', use: 'Copy', svg: 'Drawing', switch: 'Group' };

export function nameOf(el: Element): string {
	const label = el.getAttributeNS(INKSCAPE, 'label') || el.getAttribute('id');
	if (label) return label;
	if (el.localName === 'text') return el.textContent?.trim().replace(/\s+/g, ' ').slice(0, 40) || 'Text';
	return NAMES[el.localName] ?? el.localName;
}

export function rename(el: Element, name: string): void {
	if (el.hasAttributeNS(INKSCAPE, 'label')) el.setAttributeNS(INKSCAPE, 'inkscape:label', name);
	else {
		const id = name.trim().replace(/[^\p{L}\p{N}_.-]+/gu, '-');
		const before = el.getAttribute('id');
		if (!id || id === before || el.ownerDocument.getElementById(id)) return;
		if (before) replaceId(el.ownerDocument.documentElement, before, id);
		el.setAttribute('id', id);
	}
}

/** Everything that points at an id goes on doing so. */
function replaceId(root: Element, from: string, to: string): void {
	const url = new RegExp(`url\\((['"]?)#${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1\\)`, 'g');
	for (const el of [root, ...root.querySelectorAll('*')])
		for (const a of [...el.attributes]) {
			if (a.localName === 'href' && a.value === `#${from}`) a.value = `#${to}`;
			else if (a.value.includes(`#${from}`)) a.value = a.value.replace(url, `url(#${to})`);
		}
}

// ---- moving, sizing and turning ---------------------------------------------------

const number = (el: Element, name: string) => {
	const text = el.getAttribute(name);
	if (!text) return 0;
	return /^\s*[-+]?[\d.]+(e[-+]?\d+)?(px)?\s*$/i.test(text) ? parseFloat(text) : NaN;
};
const set = (el: Element, name: string, value: number) => el.setAttribute(name, short(value));

export function pointsOf(el: Element): Point[] {
	const n = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
	const out: Point[] = [];
	for (let i = 0; i + 1 < n.length; i += 2) if (Number.isFinite(n[i]) && Number.isFinite(n[i + 1])) out.push({ x: n[i]!, y: n[i + 1]! });
	return out;
}

/** Puts a change into the shape itself, which keeps the file clean and lines as thick as they were. Returns whether that could be done. */
function bake(el: Element, m: Matrix): boolean {
	const upright = Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;
	// These follow the coordinates of the element, which would no longer be theirs.
	const refers = (a: string) => /url\(/.test(el.getAttribute(a) ?? '');
	if (['clip-path', 'mask', 'filter'].some(refers) || /(clip-path|mask|filter)[^;]*url\(/.test(el.getAttribute('style') ?? '')) return false;
	// A gradient of its box goes along, but does not turn or flip.
	if (['fill', 'stroke', 'style'].some(refers) && !(upright && m[0] > 0 && m[3] > 0 && followsBox(el))) return false;
	const moved = upright && Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[3] - 1) < 1e-9;
	switch (el.localName) {
		case 'path': {
			const path = parsePath(el.getAttribute('d') ?? '');
			if (!path.length) return false;
			el.setAttribute('d', writePath(transformPath(path, m)));
			return true;
		}
		case 'polygon':
		case 'polyline':
			el.setAttribute('points', pointsOf(el).map((p) => applyTo(m, p)).map((p) => `${short(p.x)},${short(p.y)}`).join(' '));
			return true;
		case 'line': {
			const [a, b] = [1, 2].map((i) => applyTo(m, { x: number(el, `x${i}`), y: number(el, `y${i}`) })) as [Point, Point];
			if ([a.x, a.y, b.x, b.y].some(Number.isNaN)) return false;
			set(el, 'x1', a.x);
			set(el, 'y1', a.y);
			set(el, 'x2', b.x);
			set(el, 'y2', b.y);
			return true;
		}
		case 'rect':
		case 'image': {
			if (!upright) return false;
			if (el.localName === 'image' && (m[0] < 0 || m[3] < 0)) return false;
			const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((n) => number(el, n)) as [number, number, number, number];
			if ([x, y, w, h].some(Number.isNaN)) return false;
			const [a, b] = [applyTo(m, { x, y }), applyTo(m, { x: x + w, y: y + h })];
			set(el, 'x', Math.min(a.x, b.x));
			set(el, 'y', Math.min(a.y, b.y));
			if (moved) return true;
			set(el, 'width', Math.abs(b.x - a.x));
			set(el, 'height', Math.abs(b.y - a.y));
			if (el.localName === 'image') el.setAttribute('preserveAspectRatio', 'none');
			return true;
		}
		case 'circle':
		case 'ellipse': {
			if (!upright) return false;
			const [cx, cy] = [number(el, 'cx'), number(el, 'cy')];
			const circle = el.localName === 'circle';
			if (circle && Math.abs(Math.abs(m[0]) - Math.abs(m[3])) > 1e-6) return false;
			const p = applyTo(m, { x: cx, y: cy });
			if (Number.isNaN(p.x) || Number.isNaN(p.y)) return false;
			set(el, 'cx', p.x);
			set(el, 'cy', p.y);
			if (circle) set(el, 'r', number(el, 'r') * Math.abs(m[0]));
			else {
				set(el, 'rx', number(el, 'rx') * Math.abs(m[0]));
				set(el, 'ry', number(el, 'ry') * Math.abs(m[3]));
			}
			return true;
		}
		case 'text':
		case 'use': {
			if (!moved) return false;
			const parts = [el, ...(el.localName === 'text' ? el.querySelectorAll('tspan') : [])];
			if (parts.some((p) => ['x', 'y'].some((a) => p.hasAttribute(a) && Number.isNaN(number(p, a))))) return false;
			for (const p of parts) {
				if (p === el || p.hasAttribute('x')) set(p, 'x', number(p, 'x') + m[4]);
				if (p === el || p.hasAttribute('y')) set(p, 'y', number(p, 'y') + m[5]);
			}
			return true;
		}
	}
	return false;
}

export const transformOf = (el: Element): Matrix => parseTransform(el.getAttribute('transform'));

export function setTransform(el: Element, m: Matrix): void {
	const text = writeTransform(m);
	if (text) el.setAttribute('transform', text);
	else el.removeAttribute('transform');
}

/** Changes an element by `m`, given in the coordinates of its parent. */
export function change(el: Element, m: Matrix): void {
	const own = transformOf(el);
	const plain = !writeTransform(own);
	// The stretched circle is an ellipse.
	if (plain && el.localName === 'circle' && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && Math.abs(Math.abs(m[0]) - Math.abs(m[3])) > 1e-6) {
		const r = number(el, 'r');
		if (!Number.isNaN(r)) {
			const ellipse = retag(el, 'ellipse', ['r']);
			set(ellipse, 'rx', r);
			set(ellipse, 'ry', r);
			el = ellipse;
		}
	}
	if (plain && bake(el, m)) return el.removeAttribute('transform');
	setTransform(el, multiply(m, own));
}

/** The same element under another name. Callers that hold on to it find it with {@link current}. */
function retag(el: Element, tag: string, without: string[]): Element {
	const next = el.ownerDocument.createElementNS(SVG, tag);
	for (const a of [...el.attributes]) if (!without.includes(a.name)) next.setAttributeNS(a.namespaceURI, a.name, a.value);
	next.append(...el.childNodes);
	el.replaceWith(next);
	successors.set(el, next);
	return next;
}
const successors = new WeakMap<Element, Element>();
/** What an element became when it changed into another kind. */
export function current(el: Element): Element {
	for (let next = successors.get(el); next; next = successors.get(el)) el = next;
	return el;
}

// ---- shapes and points ------------------------------------------------------------

/** The outline of a shape as path data. */
export function outline(el: Element): string | undefined {
	const n = (name: string) => number(el, name) || 0;
	switch (el.localName) {
		case 'path':
			return el.getAttribute('d') ?? '';
		case 'line':
			return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
		case 'polyline':
		case 'polygon': {
			const points = pointsOf(el);
			return points.length ? `M${points.map((p) => `${p.x} ${p.y}`).join('L')}${el.localName === 'polygon' ? 'Z' : ''}` : '';
		}
		case 'circle':
		case 'ellipse': {
			const [cx, cy] = [n('cx'), n('cy')];
			const [rx, ry] = el.localName === 'circle' ? [n('r'), n('r')] : [n('rx'), n('ry')];
			return `M${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}Z`;
		}
		case 'rect': {
			const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')];
			const rx = Math.min(w / 2, n(el.hasAttribute('rx') ? 'rx' : 'ry'));
			const ry = Math.min(h / 2, n(el.hasAttribute('ry') ? 'ry' : 'rx'));
			if (!rx || !ry) return `M${x} ${y}h${w}v${h}h${-w}Z`;
			const corner = (dx: number, dy: number) => `a${rx} ${ry} 0 0 1 ${dx} ${dy}`;
			return `M${x + rx} ${y}h${w - 2 * rx}${corner(rx, ry)}v${h - 2 * ry}${corner(-rx, ry)}h${2 * rx - w}${corner(-rx, -ry)}v${2 * ry - h}${corner(rx, -ry)}Z`;
		}
	}
	return undefined;
}

export const nodesOf = (el: Element): Subpath[] => toNodes(parsePath(outline(el) ?? ''));

/** Writes changed points; a shape becomes a path. */
export function setNodes(el: Element, paths: readonly Subpath[]): Element {
	const path = el.localName === 'path' ? el : retag(el, 'path', ['x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2', 'points']);
	path.setAttribute('d', writePath(fromNodes(paths)));
	return path;
}

// ---- how it looks -----------------------------------------------------------------

export type Look = 'fill' | 'stroke' | 'stroke-width' | 'stroke-dasharray' | 'stroke-linecap' | 'stroke-linejoin' | 'opacity' | 'font-size' | 'font-family' | 'font-weight' | 'font-style' | 'text-anchor' | 'display';

/** Sets a look where it wins: rules of the drawing go before attributes, and a style of the element before both. */
export function setLook(el: Element, name: Look, value: string | undefined): void {
	const style = (el as SVGElement).style;
	const own = el.getAttribute('style');
	const styled = !!style?.getPropertyValue(name);
	if (styled) style.removeProperty(name);
	if (own !== null && !el.getAttribute('style')?.trim()) el.removeAttribute('style');
	if (value === undefined) return el.removeAttribute(name);
	const rules = !!el.ownerDocument.querySelector('style');
	if (styled || rules) {
		el.removeAttribute(name);
		style.setProperty(name, value);
	} else el.setAttribute(name, value);
	// A group's children may say otherwise.
	if (isGroup(el) && name !== 'opacity' && name !== 'display') for (const child of objectsIn(el)) setLook(child, name, value);
}

// ---- groups and order ---------------------------------------------------------------

/** Elements in the order they are drawn, without those inside others of them. */
export function inOrder(elements: readonly Element[]): Element[] {
	return elements.filter((el) => !elements.some((o) => o !== el && o.contains(el))).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

/** Puts an element with a line of its own, indented as its neighbours are. */
export function insert(parent: Element, el: Element, before: ChildNode | null = null): void {
	const first = parent.firstChild;
	const indent = first?.nodeType === 3 && /^\s*$/.test(first.nodeValue!) ? first.nodeValue! : undefined;
	if (before) {
		parent.insertBefore(el, before);
		if (indent && before.nodeType === 3) parent.insertBefore(parent.ownerDocument.createTextNode(indent), el);
		else if (indent) parent.insertBefore(parent.ownerDocument.createTextNode(indent), before);
		return;
	}
	const last = parent.lastChild;
	const closing = last?.nodeType === 3 && /^\s*$/.test(last.nodeValue!) ? last : null;
	if (indent && closing && closing !== first) {
		parent.insertBefore(parent.ownerDocument.createTextNode(indent), closing);
		parent.insertBefore(el, closing);
	} else parent.insertBefore(el, closing === first ? null : closing);
}

export function removeElement(el: Element): void {
	const space = el.previousSibling;
	if (space?.nodeType === 3 && /^\s*$/.test(space.nodeValue!)) space.remove();
	el.remove();
}

export function group(elements: readonly Element[]): Element | undefined {
	const list = inOrder(elements);
	const last = list.at(-1);
	if (!last?.parentElement) return undefined;
	const parent = last.parentElement;
	const g = last.ownerDocument.createElementNS(SVG, 'g');
	parent.insertBefore(g, last.nextSibling);
	for (const el of list) if (el.parentElement === parent) g.append(el);
	return g;
}

/** What a group hands down to what is in it. */
const INHERITED = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity', 'fill-opacity', 'fill-rule', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor'];

/** Gives a part what it has from its group. */
export function handDown(g: Element, child: Element): void {
	const style = (g as SVGElement).style;
	for (const name of INHERITED) {
		const value = style?.getPropertyValue(name) || g.getAttribute(name);
		if (value && !child.hasAttribute(name) && !(child as SVGElement).style?.getPropertyValue(name)) child.setAttribute(name, value);
	}
	const opacity = Number(g.getAttribute('opacity') ?? 1);
	if (opacity < 1) child.setAttribute('opacity', short(opacity * Number(child.getAttribute('opacity') ?? 1)));
}

export function ungroup(g: Element): Element[] {
	const own = transformOf(g);
	const children = objectsIn(g);
	for (const child of children) {
		handDown(g, child);
		if (writeTransform(own)) change(child, own);
	}
	const now = children.map(current);
	g.replaceWith(...g.childNodes);
	return now;
}

export type Order = 'front' | 'forward' | 'backward' | 'back';
export function reorder(elements: readonly Element[], order: Order): void {
	const list = inOrder(elements);
	const chosen = new Set(list);
	const next = (el: Element, step: 'nextElementSibling' | 'previousElementSibling') => {
		let at = el[step];
		while (at && !isObject(at)) at = at[step];
		return at;
	};
	if (order === 'front') for (const el of list) el.parentElement!.append(el);
	else if (order === 'back') for (const el of [...list].reverse()) el.parentElement!.insertBefore(el, objectsIn(el.parentElement!)[0]!);
	else if (order === 'forward')
		for (const el of [...list].reverse()) {
			const after = next(el, 'nextElementSibling');
			if (after && !chosen.has(after)) after.after(el);
		}
	else
		for (const el of list) {
			const before = next(el, 'previousElementSibling');
			if (before && !chosen.has(before)) before.before(el);
		}
}

/** Copies with ids of their own, which copied parts go on pointing at. */
export function duplicate(el: Element): Element {
	const copy = el.cloneNode(true) as Element;
	const taken = (id: string) => !!el.ownerDocument.getElementById(id);
	for (const part of [copy, ...copy.querySelectorAll('[id]')]) {
		const id = part.getAttribute('id');
		if (!id) continue;
		let n = 2;
		while (taken(`${id}-${n}`)) n++;
		replaceId(copy, id, `${id}-${n}`);
		part.setAttribute('id', `${id}-${n}`);
	}
	return copy;
}

// ---- text -------------------------------------------------------------------------

export function textOf(el: Element): string {
	const spans = [...el.children].filter((c) => c.localName === 'tspan');
	if (spans.length < 2) return el.textContent?.replace(/\s+/g, ' ').trim() ?? '';
	return spans.map((s) => s.textContent ?? '').join('\n');
}

export function setText(el: Element, text: string): void {
	const lines = text.replace(/\r/g, '').split('\n');
	if (lines.length < 2) return void (el.textContent = text);
	const x = el.getAttribute('x') ?? '0';
	el.replaceChildren(
		...lines.map((line, i) => {
			const span = el.ownerDocument.createElementNS(SVG, 'tspan');
			span.setAttribute('x', x);
			if (i) span.setAttribute('dy', '1.2em');
			// An empty line would take no room.
			span.textContent = line || '\u00a0';
			return span;
		})
	);
}

export function make(document: XMLDocument, tag: string, attributes: Record<string, string | number>): Element {
	const el = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, typeof value === 'number' ? short(value) : value);
	return el;
}

/** Parts of another drawing, to be put into this one. */
export function pasted(text: string, into: XMLDocument): Element[] {
	const wrapped = /<svg[\s>]/.test(text) ? text : `<svg xmlns="${SVG}" xmlns:xlink="${XLINK}">${text}</svg>`;
	const { root } = readDrawing(wrapped);
	const parts = [...root.children].filter((c) => isObject(c) || c.localName === 'defs' || c.localName === 'style');
	return parts.map((p) => into.importNode(p, true));
}

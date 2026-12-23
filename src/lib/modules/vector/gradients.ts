import { insert, make, setLook, SVG, transformOf } from './drawing';
import { IDENTITY, parseTransform, short, type Box, type Matrix, type Point } from './path';

/** Fills and lines that go from one colour to another. */
export interface Stop {
	/** 0 to 1. */
	at: number;
	/** As `#rrggbb`. */
	color: string;
	opacity: number;
}
export interface Gradient {
	kind: 'linear' | 'radial';
	/** Where it begins and ends; for a radial one the middle and a point on its edge. */
	from: Point;
	to: Point;
	/** Where the light of a radial one seems to come from, when not from the middle. */
	focus?: Point;
	/** Whether those are parts of the box around the shape, rather than places in the drawing. */
	inBox: boolean;
	transform: Matrix;
	stops: Stop[];
}
export type Paint = 'fill' | 'stroke';

const XLINK = 'http://www.w3.org/1999/xlink';
const isGradient = (el: Element | null | undefined): el is Element => el?.localName === 'linearGradient' || el?.localName === 'radialGradient';

/** The id in `url(#id)`. */
export const target = (value: string | undefined): string | undefined => /url\(\s*["']?#([^"')]+)/.exec(value ?? '')?.[1];
export function gradientAt(document: Document, value: string | undefined): Element | undefined {
	const id = target(value);
	const el = id ? document.getElementById(id) : undefined;
	return isGradient(el) ? el : undefined;
}

/** A gradient and those it takes the rest from. */
function chain(el: Element): Element[] {
	const out = [el];
	for (;;) {
		const last = out.at(-1)!;
		const href = last.getAttribute('href') ?? last.getAttributeNS(XLINK, 'href');
		const next = href?.startsWith('#') ? last.ownerDocument.getElementById(href.slice(1)) : undefined;
		if (!isGradient(next) || out.includes(next)) return out;
		out.push(next);
	}
}

export function readGradient(el: Element, page: Box, look: (stop: Element) => { color: string; opacity: number }): Gradient {
	const all = chain(el);
	const find = (name: string) => all.find((g) => g.hasAttribute(name))?.getAttribute(name) ?? undefined;
	const inBox = find('gradientUnits') !== 'userSpaceOnUse';
	const number = (name: string, otherwise: number, side: number) => {
		const text = find(name)?.trim();
		if (!text) return inBox ? otherwise : otherwise * side;
		const n = parseFloat(text);
		return !Number.isFinite(n) ? otherwise : text.endsWith('%') ? (n / 100) * (inBox ? 1 : side) : n;
	};
	const { width: w, height: h } = page;
	const radial = el.localName === 'radialGradient';
	const from = radial ? { x: number('cx', 0.5, w), y: number('cy', 0.5, h) } : { x: number('x1', 0, w), y: number('y1', 0, h) };
	const to = radial ? { x: from.x + number('r', 0.5, Math.hypot(w, h) / Math.SQRT2), y: from.y } : { x: number('x2', 1, w), y: number('y2', 0, h) };
	const focus = radial && (find('fx') || find('fy')) ? { x: number('fx', from.x, 1), y: number('fy', from.y, 1) } : undefined;
	const stops: Stop[] = [];
	for (const stop of all.map((g) => [...g.children].filter((c) => c.localName === 'stop')).find((s) => s.length) ?? []) {
		const text = stop.getAttribute('offset') ?? '0';
		const n = parseFloat(text) / (text.trim().endsWith('%') ? 100 : 1) || 0;
		// One that lies before the last counts from there.
		stops.push({ at: Math.min(1, Math.max(stops.at(-1)?.at ?? 0, n)), ...look(stop) });
	}
	return { kind: radial ? 'radial' : 'linear', from, to, ...(focus && { focus }), inBox, transform: parseTransform(find('gradientTransform')), stops };
}

/** How often something in the drawing points at an id. */
function uses(document: Document, id: string): number {
	let n = 0;
	const root = document.documentElement;
	for (const el of [root, ...root.querySelectorAll('*')]) {
		for (const a of el.attributes) if ((a.localName === 'href' && a.value === `#${id}`) || (a.value.includes('url(') && [...a.value.matchAll(/url\([^)]*\)/g)].some(([u]) => target(u) === id))) n++;
		if (el.localName === 'style' && [...(el.textContent ?? '').matchAll(/url\([^)]*\)/g)].some(([u]) => target(u) === id)) n += 2;
	}
	return n;
}

function freeId(document: Document): string {
	let n = 1;
	while (document.getElementById(`gradient-${n}`)) n++;
	return `gradient-${n}`;
}

function defsOf(document: XMLDocument): Element {
	const root = document.documentElement;
	const found = [...root.children].find((c) => c.localName === 'defs');
	if (found) return found;
	const defs = make(document, 'defs', {});
	insert(root, defs, root.firstElementChild);
	return defs;
}

function write(el: Element, g: Gradient): void {
	for (const a of [...el.attributes]) if (a.name !== 'id' && a.name !== 'spreadMethod') el.removeAttributeNode(a);
	const digits = g.inBox ? 4 : 3;
	const set = (name: string, n: number) => el.setAttribute(name, short(n, digits));
	if (g.kind === 'linear') {
		set('x1', g.from.x);
		set('y1', g.from.y);
		set('x2', g.to.x);
		set('y2', g.to.y);
	} else {
		set('cx', g.from.x);
		set('cy', g.from.y);
		set('r', Math.max(0.0001, Math.hypot(g.to.x - g.from.x, g.to.y - g.from.y)));
		if (g.focus) {
			set('fx', g.focus.x);
			set('fy', g.focus.y);
		}
	}
	if (!g.inBox) el.setAttribute('gradientUnits', 'userSpaceOnUse');
	if (g.transform.some((n, i) => Math.abs(n - IDENTITY[i]!) > 1e-9)) el.setAttribute('gradientTransform', `matrix(${g.transform.map((n) => short(n, 6)).join(' ')})`);
	el.replaceChildren(
		...g.stops.map((s) => {
			const stop = el.ownerDocument.createElementNS(SVG, 'stop');
			stop.setAttribute('offset', short(s.at));
			stop.setAttribute('stop-color', s.color);
			if (s.opacity < 1) stop.setAttribute('stop-opacity', short(s.opacity));
			return stop;
		})
	);
}

/** Paints with a gradient. `value` is what it is painted with now: a gradient used here only is changed, one that others use stays as it is. */
export function setGradient(el: Element, which: Paint, value: string | undefined, g: Gradient): void {
	const document = el.ownerDocument as XMLDocument;
	const now = gradientAt(document, value);
	const own = now && now.localName === `${g.kind}Gradient` && uses(document, now.id) === 1 ? now : undefined;
	if (own) return write(own, g);
	const next = make(document, `${g.kind}Gradient`, { id: freeId(document) });
	const spread = now && chain(now).find((c) => c.hasAttribute('spreadMethod'))?.getAttribute('spreadMethod');
	if (spread) next.setAttribute('spreadMethod', spread);
	insert(defsOf(document), next);
	write(next, g);
	setLook(el, which, `url(#${next.id})`);
	dropUnused(document, value);
}

/** Takes away a gradient that nothing is painted with any more. */
export function dropUnused(document: Document, value: string | undefined): void {
	const el = gradientAt(document, value);
	if (!el || uses(document, el.id)) return;
	const space = el.previousSibling;
	if (space?.nodeType === 3 && !space.nodeValue!.trim()) space.remove();
	el.remove();
}

/** From the numbers of a gradient to the coordinates of the shape it paints. */
export function placement(g: Gradient, box: Box): Matrix {
	const [a, b, c, d, e, f] = g.transform;
	if (!g.inBox) return g.transform;
	return [a * box.width, b * box.height, c * box.width, d * box.height, e * box.width + box.x, f * box.height + box.y];
}

/** Whether a shape can be moved and sized by its own numbers, with its gradients following by themselves. */
export function followsBox(el: Element): boolean {
	return (['fill', 'stroke'] as const).every((name) => {
		const value = (el as SVGElement).style?.getPropertyValue(name) || el.getAttribute(name) || '';
		if (!value.includes('url(')) return true;
		const g = gradientAt(el.ownerDocument, value);
		return !!g && !chain(g).some((c) => c.getAttribute('gradientUnits') === 'userSpaceOnUse') && !transformOf(el).some((n, i) => Math.abs(n - IDENTITY[i]!) > 1e-9);
	});
}

/** The colour at a place between the stops. */
export function between(stops: readonly Stop[], at: number): Omit<Stop, 'at'> {
	const after = stops.findIndex((s) => s.at >= at);
	const [a, b] = [stops[after < 0 ? stops.length - 1 : Math.max(0, after - 1)], stops[after < 0 ? stops.length - 1 : after]];
	if (!a || !b) return { color: '#000000', opacity: 1 };
	const t = b.at > a.at ? Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at))) : 1;
	const part = (s: Stop, i: number) => parseInt(s.color.slice(1 + i * 2, 3 + i * 2), 16) || 0;
	const color = `#${[0, 1, 2].map((i) => Math.round(part(a, i) + (part(b, i) - part(a, i)) * t).toString(16).padStart(2, '0')).join('')}`;
	return { color, opacity: a.opacity + (b.opacity - a.opacity) * t };
}

export const css = (stops: readonly Stop[]): string =>
	`linear-gradient(90deg, ${(stops.length ? stops : [{ at: 0, color: '#000000', opacity: 0 }]).map((s) => `${s.color}${Math.round(s.opacity * 255).toString(16).padStart(2, '0')} ${short(s.at * 100, 1)}%`).join(', ')}${stops.length === 1 ? `, ${stops[0]!.color} 100%` : ''})`;

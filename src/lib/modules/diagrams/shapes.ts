import type { Point } from '#lib/modules/vector/path.ts';

/** Helpers for drawing diagrams of other programs as SVG text. */

export const esc = (text: unknown): string => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const num = (n: number): string => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '0');
/** Colours come from the file: only what is one is let through. */
export const colour = (value: unknown, otherwise = 'none'): string => {
	const text = String(value ?? '').trim();
	if (!text || text === 'default' || text === 'inherit') return otherwise;
	if (text === 'transparent' || text === 'none') return 'none';
	return /^(#[\da-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%/]+\))$/i.test(text) ? text : otherwise;
};

export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}
export function boxOf(points: readonly Point[]): Box {
	const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
	const [x, y] = [Math.min(...xs), Math.min(...ys)];
	return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
export class Bounds {
	x1 = Infinity;
	y1 = Infinity;
	x2 = -Infinity;
	y2 = -Infinity;
	add(...points: Point[]): void {
		for (const p of points) {
			if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
			this.x1 = Math.min(this.x1, p.x);
			this.y1 = Math.min(this.y1, p.y);
			this.x2 = Math.max(this.x2, p.x);
			this.y2 = Math.max(this.y2, p.y);
		}
	}
	svg(body: string, margin = 16): string {
		const [x, y, w, h] = this.x1 <= this.x2 ? [this.x1 - margin, this.y1 - margin, this.x2 - this.x1 + 2 * margin, this.y2 - this.y1 + 2 * margin] : [0, 0, 100, 100];
		return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(w)}" height="${num(h)}" viewBox="${num(x)} ${num(y)} ${num(w)} ${num(h)}">\n${body}</svg>\n`;
	}
}

/** Where the line from the middle of a shape to a point leaves it. */
export function borderPoint(box: Box, shape: string | undefined, towards: Point, gap = 0): Point {
	const m = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	const [dx, dy] = [towards.x - m.x, towards.y - m.y];
	if (!dx && !dy) return m;
	const [w, h] = [box.width / 2 || 0.01, box.height / 2 || 0.01];
	const k = (shape === 'ellipse' || shape === 'cloud' ? 1 / Math.hypot(dx / w, dy / h) : shape === 'rhombus' || shape === 'diamond' ? 1 / (Math.abs(dx) / w + Math.abs(dy) / h) : Math.min(w / (Math.abs(dx) || 1e-9), h / (Math.abs(dy) || 1e-9))) + gap / Math.hypot(dx, dy);
	return { x: m.x + dx * k, y: m.y + dy * k };
}

let measure: CanvasRenderingContext2D | null | undefined;
export function widthOf(text: string, size: number, family = 'sans-serif', bold = false): number {
	if (measure === undefined) measure = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
	if (!measure) return text.length * size * 0.55;
	measure.font = `${bold ? 'bold ' : ''}${size}px ${family}`;
	return measure.measureText(text).width;
}

export function wrap(text: string, width: number, size: number, family?: string, bold?: boolean): string[] {
	return text.split('\n').flatMap((line) => {
		if (!(width > 0) || widthOf(line, size, family, bold) <= width) return [line];
		const out: string[] = [];
		let current = '';
		for (const word of line.split(/(?<=\s)/)) {
			if (current && widthOf((current + word).trimEnd(), size, family, bold) > width) {
				out.push(current.trimEnd());
				current = word;
			} else current += word;
		}
		return [...out, current.trimEnd()];
	});
}

export interface TextLook {
	size: number;
	family: string;
	fill: string;
	anchor: 'start' | 'middle' | 'end';
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	/** Height of a line, in font sizes. */
	line?: number;
	halo?: string;
}
/** Lines of text; `y` is the top of the first. */
export function textSvg(lines: readonly string[], x: number, y: number, look: TextLook): string {
	const step = look.size * (look.line ?? 1.2);
	const spans = lines.map((line, i) => `<tspan x="${num(x)}" y="${num(y + i * step + step / 2 + look.size * 0.35)}">${esc(line) || '\u00a0'}</tspan>`).join('');
	const extra = `${look.bold ? ' font-weight="bold"' : ''}${look.italic ? ' font-style="italic"' : ''}${look.underline ? ' text-decoration="underline"' : ''}${look.halo ? ` stroke="${look.halo}" stroke-width="4" stroke-linejoin="round" paint-order="stroke"` : ''}`;
	return `<text font-family="${esc(look.family)}" font-size="${num(look.size)}" fill="${look.fill}" text-anchor="${look.anchor}" xml:space="preserve"${extra}>${spans}</text>`;
}

/** The end of a line. `from` is the point before it. */
export function arrowHead(kind: string, tip: Point, from: Point, size: number, stroke: string, width: number, filled = true): string {
	const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
	const at = (back: number, side: number): Point => ({ x: tip.x - Math.cos(angle) * back - Math.sin(angle) * side, y: tip.y - Math.sin(angle) * back + Math.cos(angle) * side });
	const d = (points: Point[], close: boolean) => `<path d="M${points.map((p) => `${num(p.x)} ${num(p.y)}`).join('L')}${close ? 'Z' : ''}" fill="${close && filled ? stroke : close ? '#ffffff' : 'none'}" stroke="${stroke}" stroke-width="${num(width)}" stroke-linejoin="round" stroke-linecap="round"/>`;
	switch (kind) {
		case 'open':
			return d([at(size, size / 2), tip, at(size, -size / 2)], false);
		case 'triangle':
			return d([at(size, size / 2.4), tip, at(size, -size / 2.4)], true);
		case 'classic':
			return d([at(size, size / 2.4), tip, at(size, -size / 2.4), at(size * 0.7, 0)], true);
		case 'diamond':
			return d([tip, at(size * 0.8, size / 2.6), at(size * 1.6, 0), at(size * 0.8, -size / 2.6)], true);
		case 'bar':
			return d([at(0, size / 2), at(0, -size / 2)], false);
		case 'circle': {
			const c = at(size / 2.4, 0);
			return `<circle cx="${num(c.x)}" cy="${num(c.y)}" r="${num(size / 2.4)}" fill="${filled ? stroke : '#ffffff'}" stroke="${stroke}" stroke-width="${num(width)}"/>`;
		}
	}
	return '';
}

/** A smooth line through points. */
export function curveThrough(points: readonly Point[], closed = false): string {
	if (points.length < 3) return `M${points.map((p) => `${num(p.x)} ${num(p.y)}`).join('L')}`;
	const at = (i: number) => (closed ? points[(i + points.length) % points.length]! : points[Math.max(0, Math.min(points.length - 1, i))]!);
	let d = `M${num(points[0]!.x)} ${num(points[0]!.y)}`;
	for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
		const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
		d += `C${num(b.x + (c.x - a.x) / 6)} ${num(b.y + (c.y - a.y) / 6)} ${num(c.x - (e.x - b.x) / 6)} ${num(c.y - (e.y - b.y) / 6)} ${num(c.x)} ${num(c.y)}`;
	}
	return d + (closed ? 'Z' : '');
}

/** Corners of a line, rounded. */
export function roundedLine(points: readonly Point[], radius: number): string {
	let d = `M${num(points[0]!.x)} ${num(points[0]!.y)}`;
	for (let i = 1; i < points.length; i++) {
		const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]];
		if (!c || !radius) {
			d += `L${num(b.x)} ${num(b.y)}`;
			continue;
		}
		const [l1, l2] = [Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - b.x, c.y - b.y)];
		const r = Math.min(radius, l1 / 2, l2 / 2);
		const towards = (p: Point, l: number) => ({ x: b.x + ((p.x - b.x) / (l || 1)) * r, y: b.y + ((p.y - b.y) / (l || 1)) * r });
		const [p, q] = [towards(a, l1), towards(c, l2)];
		d += `L${num(p.x)} ${num(p.y)}Q${num(b.x)} ${num(b.y)} ${num(q.x)} ${num(q.y)}`;
	}
	return d;
}

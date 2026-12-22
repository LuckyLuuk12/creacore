import { readBytes } from '#lib/app/native-project.ts';
import { thumbnailUrl } from '#lib/app/thumbnails.ts';
import { splitFrontmatter } from '#lib/modules/markdown/render.ts';
import { cardKind, cardTitle, type BoardModel } from './board-model.svelte';
import { arrowPath, boundsOf, curveOf, middleOf, pathOf, type Card } from './canvas';
import { cssColor } from './colors';

const MARGIN = 40;
/** Canvases beyond this many pixels a side fail in some browsers. */
const MAX_SIDE = 8000;

interface TextLine {
	text: string;
	size: number;
	bold: boolean;
	indent: number;
}

/** Markdown as lines to draw: headings larger, lists indented, marks taken out. */
export function plainLines(markdown: string): TextLine[] {
	return splitFrontmatter(markdown)
		.body.split('\n')
		.map((raw) => {
			const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
			const item = heading ? null : /^(\s*)(?:([-*+])|(\d+[.)]))\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(raw);
			const source = heading?.[2] ?? item?.[5] ?? raw.replace(/^\s*>\s?/, '');
			const text = source
				.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
				.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
				.replace(/(\*\*|__|~~|==|`)(.+?)\1/g, '$2')
				.replace(/(^|\W)[*_](\S[^*_]*)[*_](?=\W|$)/g, '$1$2');
			const mark = item ? (item[4] === undefined ? (item[3] ?? '•') : item[4] === ' ' ? '☐' : '☑') : '';
			return {
				text: mark ? `${mark} ${text}` : text,
				size: heading ? [28, 23, 19, 17, 16, 15][heading[1]!.length - 1]! : 15,
				bold: !!heading,
				indent: item ? Math.min(6, Math.floor(item[1]!.replace(/\t/g, '  ').length / 2)) * 18 : 0
			};
		});
}

async function picture(model: BoardModel, card: Card): Promise<HTMLImageElement | undefined> {
	const path = model.pathOf(card);
	if (!path) return undefined;
	const kind = cardKind(path);
	const own: string[] = [];
	try {
		let url: string | undefined;
		if (kind === 'image') {
			// From memory: a file address of its own would taint the canvas.
			url = URL.createObjectURL(new Blob([await readBytes(path)], path.toLowerCase().endsWith('.svg') ? { type: 'image/svg+xml' } : undefined));
			own.push(url);
		} else if (kind === 'video') url = await thumbnailUrl(path);
		else if (kind === 'model') url = await (await import('#lib/modules/viewer3d/still.ts')).modelStill(path);
		if (!url) return undefined;
		const image = new Image();
		image.crossOrigin = 'anonymous';
		image.src = url;
		await image.decode();
		return image;
	} catch {
		return undefined;
	} finally {
		for (const url of own) setTimeout(() => URL.revokeObjectURL(url), 10_000);
	}
}

/** Draws cards (all, or those selected) and the lines between them as a PNG. */
export async function boardPicture(model: BoardModel, scale: number, notes: (card: Card) => Promise<string | undefined>): Promise<Blob> {
	const { board, selectedCards } = model;
	const cards = selectedCards.length ? selectedCards : board.nodes;
	const box = boundsOf(cards);
	if (!box) throw new Error('This board is empty');
	const s = Math.min(scale, MAX_SIDE / (Math.max(box.width, box.height) + 2 * MARGIN));
	const canvas = document.createElement('canvas');
	canvas.width = Math.ceil((box.width + 2 * MARGIN) * s);
	canvas.height = Math.ceil((box.height + 2 * MARGIN) * s);
	const g = canvas.getContext('2d')!;
	const css = getComputedStyle(document.documentElement);
	const token = (name: string) => css.getPropertyValue(name).trim();
	const [background, surface, border, ink, muted, font] = ['--cc-bg-editor', '--cc-bg-elevated', '--cc-border-strong', '--cc-fg', '--cc-fg-muted', '--cc-font-ui'].map(token) as [string, string, string, string, string, string];
	g.fillStyle = background;
	g.fillRect(0, 0, canvas.width, canvas.height);
	g.scale(s, s);
	g.translate(MARGIN - box.x, MARGIN - box.y);
	g.textBaseline = 'top';

	const frame = (c: Card, fill: string | undefined) => {
		const color = cssColor(c.color);
		g.beginPath();
		g.roundRect(c.x, c.y, c.width, c.height, 8);
		if (fill) {
			g.fillStyle = fill;
			g.fill();
		}
		if (color) {
			g.save();
			g.globalAlpha = 0.12;
			g.fillStyle = color;
			g.fill();
			g.restore();
		}
	};
	const outline = (c: Card) => {
		g.beginPath();
		g.roundRect(c.x, c.y, c.width, c.height, 8);
		g.lineWidth = 2;
		g.strokeStyle = cssColor(c.color) ?? border;
		g.stroke();
	};
	const title = (text: string, x: number, y: number, width: number) => {
		g.font = `600 14px ${font}`;
		g.fillStyle = ink;
		g.fillText(text, x, y, width);
	};

	for (const c of cards.filter((n) => n.type === 'group')) {
		frame(c, undefined);
		outline(c);
		if (c.label) title(c.label, c.x + 12, c.y + 10, c.width - 24);
	}

	const shown = new Map(cards.map((c) => [c.id, c]));
	for (const line of board.edges) {
		const curve = curveOf(line, shown);
		if (!curve) continue;
		g.strokeStyle = g.fillStyle = cssColor(line.color) ?? muted;
		g.lineWidth = 2;
		g.stroke(new Path2D(pathOf(curve)));
		if (line.toEnd !== 'none') g.fill(new Path2D(arrowPath(curve.to, curve.endSide)));
		if (line.fromEnd === 'arrow') g.fill(new Path2D(arrowPath(curve.from, curve.startSide)));
		if (line.label) {
			const middle = middleOf(curve);
			g.font = `13px ${font}`;
			const width = g.measureText(line.label).width;
			g.fillStyle = background;
			g.fillRect(middle.x - width / 2 - 4, middle.y - 10, width + 8, 20);
			g.fillStyle = ink;
			g.fillText(line.label, middle.x - width / 2, middle.y - 8);
		}
	}

	for (const c of cards) {
		if (c.type === 'group') continue;
		frame(c, surface);
		g.save();
		g.beginPath();
		g.roundRect(c.x, c.y, c.width, c.height, 8);
		g.clip();
		const markdown = c.type === 'text' ? (c.text ?? '') : await notes(c).catch(() => undefined);
		const image = markdown === undefined ? await picture(model, c) : undefined;
		if (markdown !== undefined) {
			let y = c.y + 14;
			for (const line of plainLines(markdown)) {
				g.font = `${line.bold ? 650 : 400} ${line.size}px ${font}`;
				g.fillStyle = ink;
				const x = c.x + 16 + line.indent;
				const width = c.x + c.width - 16 - x;
				let row = '';
				for (const word of line.text.split(/(?<=\s)/)) {
					if (row && g.measureText((row + word).trimEnd()).width > width) {
						g.fillText(row, x, y);
						y += line.size * 1.5;
						row = '';
					}
					row += word;
				}
				g.fillText(row, x, y);
				y += line.size * (line.text ? 1.6 : 0.8);
				if (y > c.y + c.height) break;
			}
		} else if (image) {
			const fit = Math.min(c.width / image.naturalWidth, c.height / image.naturalHeight);
			const [w, h] = [image.naturalWidth * fit, image.naturalHeight * fit];
			g.drawImage(image, c.x + (c.width - w) / 2, c.y + (c.height - h) / 2, w, h);
		} else title(cardTitle(c), c.x + 14, c.y + c.height / 2 - 8, c.width - 28);
		g.restore();
		outline(c);
	}
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	if (!blob) throw new Error('The picture could not be made');
	return blob;
}

/**
 * Text clips: drawn once into a transparent picture at frame resolution.
 * The preview shows that picture and the export overlays the same one, so
 * what is seen is what is rendered.
 */

export interface TextStyle {
	content: string;
	font: string;
	/** Line height basis, in frame pixels. */
	size: number;
	color: string;
	bold: boolean;
	italic: boolean;
	align: 'left' | 'center' | 'right';
	/** Outline width in frame pixels (0 for none). */
	outline: number;
	outlineColor: string;
	/** Shadow softness in frame pixels (0 for none). */
	shadow: number;
	shadowColor: string;
	/** Box behind the text. */
	background: boolean;
	backgroundColor: string;
	/** 0 to 1. */
	backgroundOpacity: number;
}

export const FONTS = ['Segoe UI', 'Arial', 'Arial Black', 'Impact', 'Georgia', 'Times New Roman', 'Verdana', 'Trebuchet MS', 'Tahoma', 'Courier New', 'Comic Sans MS', 'Consolas'];

export function defaultText(frameHeight: number): TextStyle {
	return {
		content: 'Title',
		font: 'Segoe UI',
		size: Math.round(frameHeight * 0.09),
		color: '#ffffff',
		bold: true,
		italic: false,
		align: 'center',
		outline: Math.max(1, Math.round(frameHeight * 0.004)),
		outlineColor: '#000000',
		shadow: Math.round(frameHeight * 0.01),
		shadowColor: '#000000',
		background: false,
		backgroundColor: '#000000',
		backgroundOpacity: 0.6
	};
}

export function textStyleOf(value: Partial<TextStyle> | undefined, frameHeight = 1080): TextStyle {
	return { ...defaultText(frameHeight), ...value };
}

export interface TextImage {
	url: string;
	width: number;
	height: number;
}

const cache = new Map<string, TextImage>();

/** The text as a PNG data URL with its size; the same style gives the same picture. */
export function textImage(style: TextStyle): TextImage {
	const key = JSON.stringify(style);
	const hit = cache.get(key);
	if (hit) return hit;
	const canvas = drawText(style);
	const image = { url: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
	if (cache.size > 200) cache.delete(cache.keys().next().value!);
	cache.set(key, image);
	return image;
}

function fontOf(s: TextStyle): string {
	const family = /[\s,]/.test(s.font) && !/["']/.test(s.font) ? `"${s.font}"` : s.font;
	return `${s.italic ? 'italic ' : ''}${s.bold ? '700 ' : '400 '}${Math.max(1, s.size)}px ${family}, sans-serif`;
}

export function drawText(s: TextStyle): HTMLCanvasElement {
	const canvas = document.createElement('canvas');
	const ctx = canvas.getContext('2d')!;
	const lines = (s.content || ' ').split('\n');
	ctx.font = fontOf(s);
	const lineHeight = Math.max(1, s.size) * 1.2;
	const textWidth = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
	const textHeight = lineHeight * lines.length;
	const boxPad = s.background ? s.size * 0.3 : 0;
	const margin = Math.ceil(s.outline + s.shadow * 2 + 2);
	// Even sizes, as video encoders like.
	canvas.width = Math.ceil((textWidth + 2 * (boxPad + margin)) / 2) * 2;
	canvas.height = Math.ceil((textHeight + 2 * (boxPad + margin)) / 2) * 2;
	const x0 = (canvas.width - textWidth) / 2;
	const y0 = (canvas.height - textHeight) / 2;
	if (s.background) {
		ctx.globalAlpha = Math.min(1, Math.max(0, s.backgroundOpacity));
		ctx.fillStyle = s.backgroundColor;
		ctx.beginPath();
		ctx.roundRect(x0 - boxPad, y0 - boxPad, textWidth + boxPad * 2, textHeight + boxPad * 2, s.size * 0.15);
		ctx.fill();
		ctx.globalAlpha = 1;
	}
	ctx.font = fontOf(s);
	ctx.textBaseline = 'middle';
	ctx.textAlign = s.align;
	const xOf = s.align === 'left' ? x0 : s.align === 'right' ? x0 + textWidth : x0 + textWidth / 2;
	const each = (draw: (line: string, x: number, y: number) => void) => lines.forEach((line, i) => draw(line, xOf, y0 + lineHeight * (i + 0.5)));
	if (s.shadow > 0) {
		ctx.save();
		ctx.shadowColor = s.shadowColor;
		ctx.shadowBlur = s.shadow;
		ctx.shadowOffsetX = ctx.shadowOffsetY = s.shadow / 2;
		ctx.fillStyle = s.outline > 0 ? s.outlineColor : s.color;
		if (s.outline > 0) {
			ctx.strokeStyle = s.outlineColor;
			ctx.lineWidth = s.outline * 2;
			ctx.lineJoin = 'round';
			each((l, x, y) => ctx.strokeText(l, x, y));
		} else each((l, x, y) => ctx.fillText(l, x, y));
		ctx.restore();
	}
	if (s.outline > 0) {
		ctx.strokeStyle = s.outlineColor;
		ctx.lineWidth = s.outline * 2;
		ctx.lineJoin = 'round';
		each((l, x, y) => ctx.strokeText(l, x, y));
	}
	ctx.fillStyle = s.color;
	each((l, x, y) => ctx.fillText(l, x, y));
	return canvas;
}

/** Color helpers for the theme editor (the native color picker only speaks #rrggbb). */

export interface NormalizedColor {
	/** Opaque #rrggbb for the color picker. */
	hex: string;
	/** Alpha in 0..1. */
	alpha: number;
}

let context: CanvasRenderingContext2D | null | undefined;

/** Converts any CSS color to #rrggbb plus alpha. Unparseable values give black. */
export function normalizeColor(value: string): NormalizedColor {
	context ??= document.createElement('canvas').getContext('2d');
	if (!context || !CSS.supports('color', value)) return { hex: '#000000', alpha: 1 };
	context.fillStyle = '#000000';
	context.fillStyle = value;
	const normalized = String(context.fillStyle);
	if (normalized.startsWith('#')) return { hex: normalized, alpha: 1 };
	const match = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(normalized);
	if (!match) return { hex: '#000000', alpha: 1 };
	const hex = `#${[match[1], match[2], match[3]].map((c) => Math.round(Number(c)).toString(16).padStart(2, '0')).join('')}`;
	return { hex, alpha: match[4] === undefined ? 1 : Number(match[4]) };
}

/** Applies an alpha to a #rrggbb color, keeping hex notation when opaque. */
export function withAlpha(hex: string, alpha: number): string {
	if (alpha >= 1) return hex;
	const n = parseInt(hex.slice(1), 16);
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Number(alpha.toFixed(3))})`;
}

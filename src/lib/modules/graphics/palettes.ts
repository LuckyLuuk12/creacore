import { parseHex, toHex } from './image/raster';

/** A named list of colours, saved with the image editor's settings. */
export interface SavedPalette {
	name: string;
	colors: string[];
}

export const MAX_PALETTE = 256;

/** Reads GIMP (.gpl), JASC (.pal) and plain lists of hex colours (.hex, .txt). */
export function parsePalette(text: string, fallback: string): SavedPalette {
	const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim());
	const colors: string[] = [];
	let name = fallback;
	const rgb = (line: string) => {
		const m = /^(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s|$)/.exec(line);
		if (m && [m[1], m[2], m[3]].every((v) => Number(v) <= 255)) colors.push(toHex([Number(m[1]), Number(m[2]), Number(m[3]), 255]));
	};
	if (/^GIMP Palette/i.test(lines[0] ?? '')) {
		for (const line of lines.slice(1)) {
			const title = /^Name:\s*(.+)$/i.exec(line);
			if (title) name = title[1]!.trim();
			else if (!line.startsWith('#')) rgb(line);
		}
	} else if (lines[0] === 'JASC-PAL') lines.slice(3).forEach(rgb);
	else
		for (const line of lines) {
			const m = /^(?:#|0x)?([0-9a-f]{8}|[0-9a-f]{6})\b/i.exec(line);
			// Paint.NET writes the transparency first.
			if (m) colors.push(toHex(parseHex(m[1]!.length === 8 && lines.some((l) => l.startsWith(';')) ? m[1]!.slice(2) + m[1]!.slice(0, 2) : m[1]!)));
		}
	const unique = [...new Set(colors)].slice(0, MAX_PALETTE);
	if (!unique.length) throw new Error('There are no colours in this file');
	return { name, colors: unique };
}

/** The GIMP format, which Blockbench, Krita, Inkscape and Aseprite read too. It has no transparency. */
export function toGpl(palette: SavedPalette): string {
	const rows = palette.colors.map((c) => {
		const [r, g, b] = parseHex(c);
		return `${[r, g, b].map((v) => String(v).padStart(3)).join(' ')}\t${c.slice(0, 7)}`;
	});
	return `GIMP Palette\nName: ${palette.name.replace(/\s+/g, ' ')}\nColumns: 8\n#\n${rows.join('\n')}\n`;
}

export function uniqueName(name: string, taken: readonly string[]): string {
	for (let i = 1, next = name; ; next = `${name} ${++i}`) if (!taken.includes(next)) return next;
}

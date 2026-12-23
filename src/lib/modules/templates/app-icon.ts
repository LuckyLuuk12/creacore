import type { TemplateIcon } from './template';

/** Draws an icon for a new app: its first letter on a color that belongs to its name. */
async function draw(name: string, size: number, shape: TemplateIcon['shape']): Promise<Uint8Array> {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const g = canvas.getContext('2d')!;
	const hue = [...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 7);
	if (shape === 'tile') {
		const fill = g.createLinearGradient(0, 0, size, size);
		fill.addColorStop(0, `hsl(${hue} 65% 52%)`);
		fill.addColorStop(1, `hsl(${(hue + 40) % 360} 65% 38%)`);
		g.fillStyle = fill;
		g.beginPath();
		g.roundRect(0, 0, size, size, size * 0.22);
		g.fill();
	}
	const letter = ([...name].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? 'A').toUpperCase();
	g.fillStyle = '#fff';
	g.textAlign = 'center';
	g.textBaseline = 'alphabetic';
	g.font = `600 ${size * (shape === 'tile' ? 0.6 : 0.36)}px system-ui, sans-serif`;
	const m = g.measureText(letter);
	g.fillText(letter, size / 2, (size + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	if (!blob) throw new Error('The icon could not be drawn.');
	return new Uint8Array(await blob.arrayBuffer());
}

/** An icon in the format that the name of the file asks for: png, ico or icns. */
export async function appIcon(name: string, icon: TemplateIcon): Promise<Uint8Array> {
	if (/\.(ico|icns)$/i.test(icon.path)) {
		const { ICNS_BLOCKS, ICO_SIZES, writeIcns, writeIco } = await import('#lib/modules/icons-fonts/icon-set.ts');
		if (/\.ico$/i.test(icon.path)) return writeIco(await Promise.all(ICO_SIZES.map(async (size) => ({ size, png: await draw(name, size, icon.shape) }))));
		return writeIcns(await Promise.all(ICNS_BLOCKS.map(async ([type, size]) => ({ type, png: await draw(name, size, icon.shape) }))));
	}
	return draw(name, icon.size, icon.shape);
}

import type { Assets } from './textures';
import type { BlockShape } from './models';
import type { Place } from './mesh';

/** All pictures of a structure on one, so that it draws at once. */
export async function makeSheet(shapes: (BlockShape | undefined)[], assets: Assets | undefined): Promise<{ canvas: HTMLCanvasElement; places: Map<string, Place>; plain: Place }> {
	const names = [...new Set(shapes.flatMap((s) => s?.faces.flatMap((f) => f.texture ?? []) ?? []))];
	const pictures = new Map<string, ImageBitmap>();
	if (assets) {
		await Promise.all(
			names.map(async (name) => {
				const [space, path] = name.split(':') as [string, string];
				try {
					const bytes = await assets.read(`assets/${space}/textures/${path}.png`);
					if (bytes) pictures.set(name, await createImageBitmap(new Blob([bytes.slice()], { type: 'image/png' })));
				} catch {
					// Without its picture a block has its plain colour.
				}
			})
		);
	}
	const most = Math.max(16, ...[...pictures.values()].map((p) => p.width));
	const across = Math.ceil(Math.sqrt(pictures.size + 1));
	const cell = Math.min(most, Math.floor(4096 / across));
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = across * cell;
	const g = canvas.getContext('2d')!;
	g.imageSmoothingEnabled = false;
	const whole = canvas.width;
	const inset = 0.02;
	const place = (i: number): Place => [((i % across) * cell + inset) / whole, (Math.floor(i / across) * cell + inset) / whole, (cell - 2 * inset) / whole, (cell - 2 * inset) / whole];
	g.fillStyle = '#fff';
	g.fillRect(0, 0, cell, cell);
	const places = new Map<string, Place>();
	let i = 1;
	for (const [name, picture] of pictures) {
		// Moving pictures have their frames below each other; the first one will do.
		const side = Math.min(picture.width, picture.height);
		g.drawImage(picture, 0, 0, side, side, (i % across) * cell, Math.floor(i / across) * cell, cell, cell);
		places.set(name, place(i++));
		picture.close();
	}
	return { canvas, places, plain: place(0) };
}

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
	const room = Math.min(most + 8, Math.floor(4096 / across));
	// Around each picture its own edge goes on, so that seen from an angle nothing of the next one shows.
	const pad = Math.min(4, Math.floor(room / 5));
	const cell = room - 2 * pad;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = across * room;
	const g = canvas.getContext('2d')!;
	g.imageSmoothingEnabled = false;
	const whole = canvas.width;
	const inset = 0.02;
	const place = (i: number): Place => [((i % across) * room + pad + inset) / whole, (Math.floor(i / across) * room + pad + inset) / whole, (cell - 2 * inset) / whole, (cell - 2 * inset) / whole];
	g.fillStyle = '#fff';
	g.fillRect(0, 0, room, room);
	const places = new Map<string, Place>();
	let i = 1;
	for (const [name, picture] of pictures) {
		// Moving pictures have their frames below each other; the first one will do.
		const side = Math.min(picture.width, picture.height);
		// From where, how much, to where, how large: the edge before, the picture, the edge after.
		const parts = [[0, 1, 0, pad], [0, side, pad, cell], [side - 1, 1, pad + cell, pad]] as const;
		for (const [sx, sw, dx, dw] of parts) for (const [sy, sh, dy, dh] of parts) g.drawImage(picture, sx, sy, sw, sh, (i % across) * room + dx, Math.floor(i / across) * room + dy, dw, dh);
		places.set(name, place(i++));
		picture.close();
	}
	return { canvas, places, plain: place(0) };
}

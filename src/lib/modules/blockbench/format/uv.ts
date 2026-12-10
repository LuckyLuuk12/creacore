import { FACES, type Cube, type Face, type FaceName, type Uv } from './types';

/** Size of a cube in model units. */
export function sizeOf(cube: Pick<Cube, 'from' | 'to'>): [number, number, number] {
	return [cube.to[0] - cube.from[0], cube.to[1] - cube.from[1], cube.to[2] - cube.from[2]];
}

/**
 * Box UV: the six faces laid out from `uvOffset` the way Minecraft entity
 * textures are (and Blockbench draws them), sizes rounded down.
 */
export function boxUv(cube: Pick<Cube, 'from' | 'to' | 'uvOffset' | 'mirrorUv'>): Record<FaceName, Uv> {
	const [w, h, d] = sizeOf(cube).map((s) => Math.floor(Math.abs(s) + 1e-7)) as [number, number, number];
	const [u, v] = cube.uvOffset;
	const at = (fx: number, fy: number, sx: number, sy: number): Uv => [u + fx, v + fy, u + fx + sx, v + fy + sy];
	const faces: Record<FaceName, Uv> = {
		east: at(0, d, d, h),
		west: at(d + w, d, d, h),
		up: at(d + w, d, -w, -d),
		down: at(d + w * 2, 0, -w, d),
		south: at(d * 2 + w, d, w, h),
		north: at(d, d, w, h)
	};
	if (cube.mirrorUv) {
		const east = faces.east;
		faces.east = faces.west;
		faces.west = east;
		for (const name of FACES) {
			const f = faces[name];
			faces[name] = [f[2], f[1], f[0], f[3]];
		}
	}
	return faces;
}

/** Per-face UV that shows each face's own size of the texture, from the top left. */
export function autoUv(cube: Pick<Cube, 'from' | 'to'>, face: FaceName): Uv {
	const [w, h, d] = sizeOf(cube).map(Math.abs) as [number, number, number];
	const [fw, fh] = face === 'north' || face === 'south' ? [w, h] : face === 'east' || face === 'west' ? [d, h] : [w, d];
	return [0, 0, Math.min(fw, 16) || 0, Math.min(fh, 16) || 0];
}

/** Rewrites a box UV cube's faces from its offset and size. */
export function applyBoxUv(cube: Cube): void {
	if (!cube.boxUv) return;
	const uv = boxUv(cube);
	for (const name of FACES) {
		const face: Face = cube.faces[name] ?? { uv: uv[name], texture: firstTexture(cube), rotation: 0 };
		face.uv = uv[name];
		face.rotation = 0;
		cube.faces[name] = face;
	}
}

function firstTexture(cube: Cube): string | null {
	for (const name of FACES) if (cube.faces[name]?.texture) return cube.faces[name]!.texture;
	return null;
}

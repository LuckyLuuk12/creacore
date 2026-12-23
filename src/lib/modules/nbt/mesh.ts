import { SIDES, STEP, type BlockShape, type Side } from './models';
import { isAir, type Structure } from './structure';

export interface Mesh {
	positions: Float32Array;
	uvs: Float32Array;
	colours: Uint8Array;
	index: Uint32Array;
}
export interface Meshes {
	solid: Mesh;
	clear: Mesh;
	/** Not everything fits in the memory of the graphics card. */
	cut: boolean;
}

/** Place of a picture on the sheet: left, top, width, height, from 0 to 1. */
export type Place = [number, number, number, number];

const MOST_FACES = 3_000_000;
/** Light from above, as in the game: it shows the shape without shadows. */
const LIGHT: Record<Side, number> = { up: 1, down: 0.5, north: 0.8, south: 0.8, west: 0.6, east: 0.6 };

class Builder {
	positions = new Float32Array(12 * 4096);
	uvs = new Float32Array(8 * 4096);
	colours = new Uint8Array(12 * 4096);
	faces = 0;
	grow(): void {
		const larger = <T extends Float32Array | Uint8Array>(a: T, next: T): T => (next.set(a), next);
		this.positions = larger(this.positions, new Float32Array(this.positions.length * 2));
		this.uvs = larger(this.uvs, new Float32Array(this.uvs.length * 2));
		this.colours = larger(this.colours, new Uint8Array(this.colours.length * 2));
	}
	done(): Mesh {
		const n = this.faces;
		const index = new Uint32Array(n * 6);
		for (let i = 0; i < n; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
		return { positions: this.positions.slice(0, n * 12), uvs: this.uvs.slice(0, n * 8), colours: this.colours.slice(0, n * 12), index };
	}
}

/** The visible faces of the layers from `low` up to and with `high`. */
export function buildMesh(s: Structure, shapes: (BlockShape | undefined)[], places: Map<string, Place>, plain: Place, low = 0, high = s.size[1] - 1, shade = true): Meshes {
	const [w, h, l] = s.size;
	const area = w * l;
	const solid = new Builder();
	const clear = new Builder();
	const ready = shapes.map((shape, i) =>
		shape && !isAir(s.palette[i]!.name)
			? shape.faces.map((f) => {
					const [a, b, c] = f.corners as [[number, number, number], [number, number, number], [number, number, number]];
					const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - b[0], c[1] - b[1], c[2] - b[2]];
					const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
					const axis = [0, 1, 2].reduce((m, n) => (Math.abs(normal[n]!) > Math.abs(normal[m]!) + 1e-6 ? n : m), 0);
					const side = SIDES.find((d) => STEP[d][axis] === Math.sign(normal[axis]!)) ?? 'up';
					const place = (f.texture && places.get(f.texture)) || plain;
					const light = shade ? LIGHT[side] : 1;
					return {
						at: f.corners.flat(),
						uv: f.uv.flatMap(([u, v]) => [place[0] + Math.min(1, Math.max(0, u)) * place[2], place[1] + Math.min(1, Math.max(0, v)) * place[3]]),
						colour: [16, 8, 0].map((shift) => Math.round(((f.colour >> shift) & 255) * light)),
						step: f.cull && STEP[f.cull]
					};
				})
			: undefined
	);
	const covers = Uint8Array.from(shapes, (shape) => (shape?.solid ? 1 : 0));
	let cut = false;
	const [from, to] = [Math.max(0, low), Math.min(h - 1, high)];
	outer: for (let y = from; y <= to; y++)
		for (let z = 0; z < l; z++)
			for (let x = 0; x < w; x++) {
				const n = s.blocks[x + z * w + y * area]!;
				const faces = n >= 0 ? ready[n] : undefined;
				if (!faces) continue;
				const see = shapes[n]!.clear;
				const out = see ? clear : solid;
				for (const f of faces) {
					if (f.step) {
						const [nx, ny, nz] = [x + f.step[0], y + f.step[1], z + f.step[2]];
						if (nx >= 0 && nz >= 0 && nx < w && nz < l && ny >= from && ny <= to) {
							const other = s.blocks[nx + nz * w + ny * area]!;
							// Glass next to the same glass has no wall between.
							if (other >= 0 && (covers[other] || (see && s.palette[other]!.name === s.palette[n]!.name))) continue;
						}
					}
					if (solid.faces + clear.faces >= MOST_FACES) {
						cut = true;
						break outer;
					}
					if ((out.faces + 1) * 12 > out.positions.length) out.grow();
					const [p, u] = [out.faces * 12, out.faces * 8];
					for (let i = 0; i < 4; i++) {
						out.positions[p + i * 3] = x + f.at[i * 3]!;
						out.positions[p + i * 3 + 1] = y + f.at[i * 3 + 1]!;
						out.positions[p + i * 3 + 2] = z + f.at[i * 3 + 2]!;
						out.uvs[u + i * 2] = f.uv[i * 2]!;
						out.uvs[u + i * 2 + 1] = f.uv[i * 2 + 1]!;
						out.colours[p + i * 3] = f.colour[0]!;
						out.colours[p + i * 3 + 1] = f.colour[1]!;
						out.colours[p + i * 3 + 2] = f.colour[2]!;
					}
					out.faces++;
				}
			}
	return { solid: solid.done(), clear: clear.done(), cut };
}

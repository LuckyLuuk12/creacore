import type { Assets } from './textures';
import type { BlockState } from './structure';
import { boxesOf, colourOf, isClear, type Box } from './shapes';

/** The faces of a block, out of Minecraft's model files or from its simple shape. */

export type Side = 'down' | 'up' | 'north' | 'south' | 'west' | 'east';
export const SIDES: Side[] = ['down', 'up', 'north', 'south', 'west', 'east'];
export const STEP: Record<Side, [number, number, number]> = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };

export interface Face {
	/** Four corners, counter-clockwise from outside. */
	corners: [number, number, number][];
	/** 0 to 1 in the picture, for each corner. */
	uv: [number, number][];
	texture?: string;
	/** Colour over the picture, or by itself. */
	colour: number;
	/** Hidden when the block on this side covers it. */
	cull?: Side;
}
export interface BlockShape {
	faces: Face[];
	/** Covers what is next to it. */
	solid: boolean;
	clear: boolean;
}

/** Corners of a side of a box, starting top left as one looks at it. */
function cornersOf(side: Side, [x0, y0, z0, x1, y1, z1]: Box): [number, number, number][] {
	switch (side) {
		case 'up':
			return [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]];
		case 'down':
			return [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]];
		case 'north':
			return [[x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0]];
		case 'south':
			return [[x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1]];
		case 'west':
			return [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]];
		default:
			return [[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]];
	}
}
/** Where a side lies in its picture when the model does not say: as it lies in the block. */
function placeOf(side: Side, [x0, y0, z0, x1, y1, z1]: Box): [number, number, number, number] {
	switch (side) {
		case 'up':
			return [x0, z0, x1, z1];
		case 'down':
			return [x0, 1 - z1, x1, 1 - z0];
		case 'north':
			return [1 - x1, 1 - y1, 1 - x0, 1 - y0];
		case 'south':
			return [x0, 1 - y1, x1, 1 - y0];
		case 'west':
			return [z0, 1 - y1, z1, 1 - y0];
		default:
			return [1 - z1, 1 - y1, 1 - z0, 1 - y0];
	}
}
const isEdge = (side: Side, b: Box) => ({ down: b[1] <= 0, up: b[4] >= 1, north: b[2] <= 0, south: b[5] >= 1, west: b[0] <= 0, east: b[3] >= 1 })[side];
const isFull = (b: Box) => b.every((n, i) => (i < 3 ? n <= 0 : n >= 1));

/** A block in one colour. */
export function simpleShape(state: BlockState): BlockShape {
	const boxes = boxesOf(state);
	const colour = colourOf(state.name);
	const clear = isClear(state.name);
	const faces = boxes.flatMap((box) => SIDES.map((side): Face => ({ corners: cornersOf(side, box), uv: [[0, 0], [0, 1], [1, 1], [1, 0]], colour, ...(isEdge(side, box) && { cull: side }) })));
	return { faces, solid: !clear && boxes.some(isFull), clear };
}

interface ModelFace {
	uv?: [number, number, number, number];
	texture: string;
	cullface?: string;
	rotation?: number;
	tintindex?: number;
}
interface Element {
	from: [number, number, number];
	to: [number, number, number];
	rotation?: { origin?: [number, number, number]; axis: 'x' | 'y' | 'z'; angle: number; rescale?: boolean };
	faces?: Partial<Record<Side, ModelFace>>;
}
interface Model {
	parent?: string;
	textures?: Record<string, string | { sprite?: string }>;
	elements?: Element[];
}
interface Variant {
	model: string;
	x?: number;
	y?: number;
}
type When = Record<string, string | boolean | number> | { OR: When[] } | { AND: When[] };
interface States {
	variants?: Record<string, Variant | Variant[]>;
	multipart?: { when?: When; apply: Variant | Variant[] }[];
}

const split = (id: string): [space: string, path: string] => (id.includes(':') ? (id.split(':', 2) as [string, string]) : ['minecraft', id]);
const one = (v: Variant | Variant[] | undefined): Variant[] => (Array.isArray(v) ? v.slice(0, 1) : v ? [v] : []);

function holds(when: When | undefined, props: Record<string, string>): boolean {
	if (!when) return true;
	if (Array.isArray((when as { OR?: When[] }).OR)) return (when as { OR: When[] }).OR.some((w) => holds(w, props));
	if (Array.isArray((when as { AND?: When[] }).AND)) return (when as { AND: When[] }).AND.every((w) => holds(w, props));
	return Object.entries(when).every(([key, value]) => String(value).split('|').includes(props[key] ?? 'false'));
}

/** Colours that the game gives by the climate; these are those of the plains. */
function tint(name: string): number {
	if (/water|bubble/.test(name)) return 0x3f76e4;
	if (/spruce_leaves/.test(name)) return 0x619961;
	if (/birch_leaves/.test(name)) return 0x80a755;
	if (/leaves|vine/.test(name)) return 0x77ab2f;
	if (/redstone_wire/.test(name)) return 0xc00000;
	if (/lily_pad/.test(name)) return 0x208030;
	return 0x91bd59;
}

export class ModelReader {
	#json = new Map<string, Promise<unknown>>();
	constructor(private readonly assets: Assets) {}

	#read<T>(path: string): Promise<T | undefined> {
		let found = this.#json.get(path);
		if (!found) {
			found = this.assets
				.read(path)
				.then((bytes) => (bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as unknown) : undefined))
				.catch(() => undefined);
			this.#json.set(path, found);
		}
		return found as Promise<T | undefined>;
	}
	async #model(id: string): Promise<{ textures: Record<string, string>; elements: Element[] }> {
		const textures: Record<string, string> = {};
		let elements: Element[] | undefined;
		let next: string | undefined = id;
		for (let depth = 0; next && depth < 20; depth++) {
			const [space, path]: [string, string] = split(next);
			const model: Model | undefined = await this.#read<Model>(`assets/${space}/models/${path}.json`);
			if (!model) break;
			for (const [key, value] of Object.entries(model.textures ?? {})) textures[key] ??= typeof value === 'string' ? value : (value.sprite ?? '');
			if (Array.isArray(model.elements)) elements ??= model.elements;
			next = model.parent;
		}
		return { textures, elements: elements ?? [] };
	}

	/** The picture that shows best what an item is: `minecraft:item/stick`. */
	async itemTexture(id: string): Promise<string | undefined> {
		const [space, name] = split(id);
		// Since 1.21.4 an item says itself which model it has, maybe one of several.
		const item = JSON.stringify((await this.#read(`assets/${space}/items/${name}.json`)) ?? {});
		const said = [...item.matchAll(/"(?:model|base)":"([^"]+)"/g)].map((m) => m[1]!);
		for (const model of [...said, `${space}:item/${name}`, `${space}:block/${name}`]) {
			const { textures } = await this.#model(model);
			const key = ['layer0', 'all', 'front', 'side', 'texture', 'end', 'top', 'particle'].find((k) => textures[k]) ?? Object.keys(textures)[0];
			let texture = key && textures[key];
			for (let i = 0; texture?.startsWith('#') && i < 20; i++) texture = textures[texture.slice(1)];
			if (texture && !texture.startsWith('#')) return split(texture).join(':');
		}
		return undefined;
	}

	/** The faces of a block, or nothing when the files do not have it. */
	async shape(state: BlockState): Promise<BlockShape | undefined> {
		const { properties: props } = state;
		const [space, name] = split(state.name);
		if (/^(water|lava|bubble_column)$/.test(name)) {
			const simple = simpleShape(state);
			const texture = `${space}:block/${name === 'lava' ? 'lava' : 'water'}_still`;
			return { ...simple, faces: simple.faces.map((f) => ({ ...f, texture, colour: name === 'lava' ? 0xffffff : tint(name) })) };
		}
		const states = await this.#read<States>(`assets/${space}/blockstates/${name}.json`);
		if (!states) return undefined;
		const variants: Variant[] = [];
		if (states.variants) {
			const entries = Object.entries(states.variants);
			const fits = (key: string) => key.split(',').every((p) => !p.includes('=') || props[p.split('=')[0]!] === undefined || props[p.split('=')[0]!] === p.split('=')[1]);
			variants.push(...one((entries.find(([key]) => fits(key)) ?? entries[0])?.[1]));
		}
		for (const part of states.multipart ?? []) if (holds(part.when, props)) variants.push(...one(part.apply));
		const faces: Face[] = [];
		let full = false;
		for (const variant of variants) {
			const model = await this.#model(variant.model);
			for (const el of model.elements) {
				const box = [...el.from, ...el.to].map((n) => n / 16) as Box;
				if (isFull(box) && !el.rotation) full = true;
				for (const side of SIDES) {
					const face = el.faces?.[side];
					if (face) faces.push(this.#face(side, box, face, el, variant, model.textures, name));
				}
			}
		}
		if (!faces.length) return undefined;
		return { faces, solid: full && !isClear(name) && !/leaves|spawner|scaffolding/.test(name), clear: /water|stained_glass|tinted_glass|^ice$|frosted_ice|slime_block|honey_block|nether_portal/.test(name) };
	}
	#face(side: Side, box: Box, face: ModelFace, el: Element, variant: Variant, textures: Record<string, string>, name: string): Face {
		let texture = face.texture;
		for (let i = 0; texture?.startsWith('#') && i < 20; i++) texture = textures[texture.slice(1)] ?? '';
		const [u0, v0, u1, v1] = face.uv ? (face.uv.map((n) => n / 16) as [number, number, number, number]) : placeOf(side, box);
		const uv: [number, number][] = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]];
		for (let turn = ((((face.rotation ?? 0) / 90) % 4) + 4) % 4; turn >= 1; turn--) uv.push(uv.shift()!);
		let corners = cornersOf(side, box);
		const r = el.rotation;
		if (r?.angle) {
			const [ox, oy, oz] = (r.origin ?? [8, 8, 8]).map((n) => n / 16) as [number, number, number];
			const a = (r.angle * Math.PI) / 180;
			const [s, c] = [Math.sin(a), Math.cos(a)];
			const grow = r.rescale ? 1 / Math.max(Math.abs(c), Math.abs(s), 0.5) : 1;
			corners = corners.map(([x, y, z]) => {
				const [dx, dy, dz] = [x - ox, y - oy, z - oz];
				if (r.axis === 'x') return [x, oy + (dy * c - dz * s) * grow, oz + (dy * s + dz * c) * grow];
				if (r.axis === 'y') return [ox + (dx * c + dz * s) * grow, y, oz + (-dx * s + dz * c) * grow];
				return [ox + (dx * c - dy * s) * grow, oy + (dx * s + dy * c) * grow, z];
			});
		}
		let cull = SIDES.find((d) => d === face.cullface || (face.cullface === 'bottom' && d === 'down'));
		// The whole model is turned, first forward (x), then round (y), both clockwise.
		const turnX = ((((variant.x ?? 0) / 90) % 4) + 4) % 4;
		const turnY = ((((variant.y ?? 0) / 90) % 4) + 4) % 4;
		for (let i = 0; i < turnX; i++) {
			corners = corners.map(([x, y, z]) => [x, z, 1 - y]);
			cull = cull && ({ up: 'north', north: 'down', down: 'south', south: 'up', west: 'west', east: 'east' } as const)[cull];
		}
		for (let i = 0; i < turnY; i++) {
			corners = corners.map(([x, y, z]) => [1 - z, y, x]);
			cull = cull && ({ north: 'east', east: 'south', south: 'west', west: 'north', up: 'up', down: 'down' } as const)[cull];
		}
		const [space, path] = split(texture ?? '');
		return { corners, uv, colour: face.tintindex !== undefined && face.tintindex >= 0 ? tint(name) : 0xffffff, ...(path && { texture: `${space}:${path}` }), ...(cull && { cull }) };
	}
}

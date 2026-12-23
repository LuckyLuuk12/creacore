import { child, under, type NbtNode } from './nbt';
import { LEGACY } from './legacy';

/** Buildings saved from Minecraft: which block is where, whatever made the file. */

export interface BlockState {
	/** Without `minecraft:`. */
	name: string;
	properties: Record<string, string>;
}
export interface Structure {
	size: [x: number, y: number, z: number];
	palette: BlockState[];
	/** Number in the palette by `x + z * sizeX + y * sizeX * sizeZ`; -1 for none. */
	blocks: Int32Array;
	entities: number;
	kind: string;
}

/** More places than this take too much memory. */
const MOST = 100_000_000;
export const isAir = (name: string): boolean => /^(air|cave_air|void_air|structure_void)$/.test(name);

const num = (node: NbtNode | undefined): number => Number(node?.value ?? 0) || 0;
const text = (node: NbtNode | undefined): string => String(node?.value ?? '');
const short = (name: string) => name.replace(/^minecraft:/, '');

function grid(x: number, y: number, z: number): Int32Array {
	if (![x, y, z].every((n) => Number.isInteger(n) && n > 0)) throw new Error('The structure is empty');
	if (x * y * z > MOST) throw new Error(`The structure is too large to show (${x} × ${y} × ${z})`);
	return new Int32Array(x * y * z).fill(-1);
}
/** `minecraft:oak_stairs[facing=east,half=top]` */
export function parseState(state: string): BlockState {
	const m = /^([^[]*)(?:\[([^\]]*)\])?/.exec(state)!;
	const properties = Object.fromEntries((m[2] ?? '').split(',').filter(Boolean).map((p) => [p.split('=')[0]!.trim(), (p.split('=')[1] ?? '').trim()]));
	return { name: short(m[1]!.trim()), properties };
}
/** The names of these changed over the versions; the newest say `id` and `properties`. */
const stateOf = (node: NbtNode): BlockState => ({
	name: short(text(child(node, 'Name') ?? child(node, 'id') ?? child(node, 'name'))),
	properties: Object.fromEntries((child(node, 'Properties') ?? child(node, 'properties') ?? child(node, 'states'))?.children?.map((c) => [String(c.key).replace(/^minecraft:/, ''), String(c.value)]) ?? [])
});

/** Numbers of 7 bits a byte, as Sponge packs them. */
export function varints(data: ArrayLike<number>, out: Int32Array, names: number[]): void {
	let at = 0;
	for (let i = 0; i < out.length && at < data.length; i++) {
		let n = 0;
		for (let shift = 0; shift < 35; shift += 7) {
			const b = data[at++]! & 255;
			n |= (b & 127) << shift;
			if (!(b & 128)) break;
		}
		out[i] = names[n] ?? -1;
	}
}

/** Whether data is one of the known kinds of structure. */
export function structureKind(root: NbtNode): string | undefined {
	const has = (...keys: string[]) => keys.every((k) => child(root, k));
	if (has('size', 'palette', 'blocks') || has('size', 'palettes', 'blocks')) return 'Structure';
	if (has('size', 'structure')) return 'Bedrock structure';
	if (has('Regions', 'Metadata')) return 'Litematica schematic';
	if (under(root, 'Schematic', 'Blocks', 'Palette') || has('Palette', 'BlockData', 'Width')) return 'Schematic';
	if (has('Blocks', 'Data', 'Width', 'Height', 'Length')) return 'Old schematic';
	return undefined;
}

/** The boxes of a Litematica schematic, and where each is in the whole. */
export function regionsOf(root: NbtNode): { node: NbtNode; at: number[]; size: number[] }[] {
	const regions = child(root, 'Regions')!.children!.map((node) => {
		const at = ['x', 'y', 'z'].map((k) => num(under(node, 'Position', k)));
		const size = ['x', 'y', 'z'].map((k) => num(under(node, 'Size', k)));
		// A negative size runs back from the position.
		return { node, at: at.map((p, i) => (size[i]! < 0 ? p + size[i]! + 1 : p)), size: size.map(Math.abs) };
	});
	const low = [0, 1, 2].map((i) => Math.min(...regions.map((r) => r.at[i]!)));
	return regions.map((r) => ({ ...r, at: r.at.map((p, i) => p - low[i]!) }));
}

export function readStructure(root: NbtNode): Structure | undefined {
	const kind = structureKind(root);
	if (!kind) return undefined;
	const three = (node: NbtNode | undefined) => [0, 1, 2].map((i) => num(node?.children?.[i])) as [number, number, number];
	if (kind === 'Structure') {
		const size = three(child(root, 'size'));
		const blocks = grid(...size);
		const palette = (child(root, 'palette') ?? child(root, 'palettes')!.children![0])?.children?.map(stateOf) ?? [];
		for (const b of child(root, 'blocks')!.children!) {
			const [x, y, z] = three(child(b, 'pos'));
			if (x >= 0 && y >= 0 && z >= 0 && x < size[0] && y < size[1] && z < size[2]) blocks[x + z * size[0] + y * size[0] * size[2]] = num(child(b, 'state'));
		}
		return { size, palette, blocks, entities: child(root, 'entities')?.children?.length ?? 0, kind };
	}
	if (kind === 'Bedrock structure') {
		const size = three(child(root, 'size'));
		const [sx, sy, sz] = size;
		const blocks = grid(...size);
		const palette = under(root, 'structure', 'palette', 'default', 'block_palette')?.children?.map(stateOf) ?? [];
		const layers = under(root, 'structure', 'block_indices')?.children ?? [];
		// The second layer has the water in blocks; it only counts where there is nothing else.
		for (const layer of [...layers].reverse()) {
			layer.children?.forEach((c, i) => {
				const n = num(c);
				const z = i % sz;
				const y = Math.floor(i / sz) % sy;
				const x = Math.floor(i / sz / sy);
				if (n >= 0 && x < sx) blocks[x + z * sx + y * sx * sz] = n;
			});
		}
		return { size, palette, blocks, entities: under(root, 'structure', 'entities')?.children?.length ?? 0, kind };
	}
	if (kind === 'Litematica schematic') {
		const regions = regionsOf(root);
		if (!regions.length) throw new Error('The structure is empty');
		const size = [0, 1, 2].map((i) => Math.max(...regions.map((r) => r.at[i]! + r.size[i]!))) as [number, number, number];
		const blocks = grid(...size);
		const palette: BlockState[] = [];
		let entities = 0;
		for (const { node, at, size: own } of regions) {
			const start = palette.length;
			palette.push(...(child(node, 'BlockStatePalette')?.children?.map(stateOf) ?? []));
			const count = palette.length - start;
			entities += child(node, 'Entities')?.children?.length ?? 0;
			const data = child(node, 'BlockStates')?.data;
			if (!(data instanceof BigInt64Array) || !count) continue;
			const bits = Math.max(2, 32 - Math.clz32(count - 1));
			// The numbers follow each other without gaps, also over the end of a long.
			const words = new Uint32Array(data.length * 2);
			data.forEach((n, i) => {
				const u = BigInt.asUintN(64, n);
				words[i * 2] = Number(u & 0xffffffffn);
				words[i * 2 + 1] = Number(u >> 32n);
			});
			const mask = 2 ** bits - 1;
			const [ox, oy, oz] = at as [number, number, number];
			const [w, h, l] = own as [number, number, number];
			for (let i = 0; i < w * h * l; i++) {
				const bit = i * bits;
				const word = Math.floor(bit / 32);
				if (word >= words.length) break;
				const shift = bit % 32;
				let n = words[word]! >>> shift;
				if (shift + bits > 32) n |= words[word + 1]! << (32 - shift);
				n &= mask;
				if (n >= count || isAir(palette[start + n]!.name)) continue;
				const x = i % w;
				const z = Math.floor(i / w) % l;
				const y = Math.floor(i / w / l);
				blocks[ox + x + (oz + z) * size[0] + (oy + y) * size[0] * size[2]] = start + n;
			}
		}
		return { size, palette, blocks, entities, kind };
	}
	const top = child(root, 'Schematic') ?? root;
	// Sizes are written as if they had no sign.
	const size = ['Width', 'Height', 'Length'].map((k) => num(child(top, k)) & 0xffff) as [number, number, number];
	const blocks = grid(...size);
	const entities = child(top, 'Entities')?.children?.length ?? 0;
	if (kind === 'Schematic') {
		const palette: BlockState[] = [];
		const names: number[] = [];
		for (const c of (under(top, 'Blocks', 'Palette') ?? child(top, 'Palette'))?.children ?? []) names[num(c)] = palette.push(parseState(String(c.key))) - 1;
		const data = (under(top, 'Blocks', 'Data') ?? child(top, 'BlockData'))?.data;
		if (data instanceof Int8Array) varints(data, blocks, names);
		return { size, palette, blocks, entities, kind };
	}
	const ids = child(top, 'Blocks')?.data as Int8Array | undefined;
	const data = child(top, 'Data')?.data as Int8Array | undefined;
	const palette: BlockState[] = [];
	const known = new Map<number, number>();
	for (let i = 0; ids && i < Math.min(ids.length, blocks.length); i++) {
		const id = Number(ids[i]) & 255;
		if (!id) continue;
		const key = id * 16 + (Number(data?.[i] ?? 0) & 15);
		let n = known.get(key);
		if (n === undefined) known.set(key, (n = palette.push(LEGACY(id, key & 15)) - 1));
		blocks[i] = n;
	}
	return { size, palette, blocks, entities, kind };
}

/** How many of each block, most first. */
export function countBlocks(s: Structure): { name: string; count: number }[] {
	const counts = new Uint32Array(s.palette.length);
	for (const n of s.blocks) if (n >= 0 && n < counts.length) counts[n]!++;
	const names = new Map<string, number>();
	s.palette.forEach((p, i) => counts[i] && !isAir(p.name) && names.set(p.name, (names.get(p.name) ?? 0) + counts[i]!));
	return [...names].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

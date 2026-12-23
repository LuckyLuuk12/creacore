import { child, clone, make, setNumbers, under, type NbtNode } from './nbt';
import { parseState, readStructure, regionsOf, structureKind, varints, type BlockState } from './structure';

/** Replaces one kind of block by another in the file itself, whatever made it. */

export interface Change {
	undo(): void;
	redo(): void;
}

const FAMILY = /(?:^|_)(wall_hanging_sign|hanging_sign|wall_sign|sign|wall_banner|banner|wall_torch|torch|wall_head|head|wall_skull|skull|coral_wall_fan|coral_fan|coral|fence_gate|fence|trapdoor|door|stairs|slab|wall|button|pressure_plate|leaves|bed|candle|glass_pane|chest|shulker_box|carpet|lantern|chain|bars|campfire|furnace|copper_bulb|shelf|sapling|rail|piston)$/;
const PILLAR = /_(log|wood)$|^(crimson|warped|stripped_crimson|stripped_warped)_(stem|hyphae)$/;
const familyOf = (name: string) => (PILLAR.test(name) ? 'pillar' : FAMILY.exec(name)?.[1]);
/** Whether two blocks turn and connect in the same way, so that one can take over how the other stands. */
export const alike = (a: string, b: string): boolean => !!familyOf(a) && familyOf(a) === familyOf(b);

const full = (name: string) => (name.includes(':') ? name : `minecraft:${name}`);
export const stateText = ({ name, properties }: BlockState): string => {
	const list = Object.entries(properties).map(([k, v]) => `${k}=${v}`);
	return full(name) + (list.length ? `[${list.join(',')}]` : '');
};

const withKey = (node: NbtNode, key: string | number, parent: NbtNode): NbtNode => Object.assign(node, { key, parent });
function put(parent: NbtNode, key: string, value: NbtNode): void {
	const at = parent.children!.findIndex((c) => c.key === key);
	withKey(value, key, parent);
	if (at < 0) parent.children!.push(value);
	else parent.children![at] = value;
}

/** An entry of a list of blocks for another block, written with the same names as it was. */
function entryFor(before: NbtNode, target: BlockState, keep: boolean): NbtNode {
	const entry = clone(before);
	const bedrock = !!child(entry, 'states');
	put(entry, ['Name', 'id', 'name'].find((k) => child(entry, k)) ?? 'Name', make('string', full(target.name)));
	const own = Object.entries(target.properties);
	if (!own.length && keep) return entry;
	const key = ['Properties', 'properties', 'states'].find((k) => child(entry, k)) ?? (child(entry, 'id') ? 'properties' : 'Properties');
	const properties = make('compound');
	for (const [name, value] of own) {
		// Java has only texts here; Bedrock also yes or no, and numbers.
		const type = !bedrock ? 'string' : /^(true|false)$/.test(value) ? 'byte' : /^-?\d+$/.test(value) ? 'int' : 'string';
		put(properties, name, make(type, type === 'byte' ? (value === 'true' ? '1' : '0') : value));
	}
	if (own.length || bedrock) put(entry, key, properties);
	else entry.children = entry.children!.filter((c) => c.key !== key);
	return entry;
}

export function packVarints(numbers: ArrayLike<number>): Int8Array {
	const out: number[] = [];
	for (let i = 0; i < numbers.length; i++) {
		let n = numbers[i]!;
		while (n > 127) {
			out.push((n & 127) | 128);
			n >>>= 7;
		}
		out.push(n);
	}
	return Int8Array.from(out);
}

export const canReplace = (root: NbtNode): boolean => ![undefined, 'Old schematic'].includes(structureKind(root));

/** The change that puts `target` where `from` (a name) is; undefined when there is none of it. */
export function replaceBlocks(root: NbtNode, from: string, target: BlockState): Change | undefined {
	const kind = structureKind(root);
	if (!kind || !canReplace(root)) throw new Error('This kind of file has numbers for its blocks, and cannot be changed here');
	const structure = readStructure(root)!;
	const changes: Change[] = [];
	const setChildren = (node: NbtNode, children: NbtNode[]) => {
		const before = node.children!;
		const number = (list: NbtNode[]) => node.type === 'list' && list.forEach((c, i) => (c.key = i));
		children.forEach((c) => (c.parent = node));
		changes.push({ redo: () => ((node.children = children), number(children)), undo: () => ((node.children = before), number(before)) });
	};
	const setData = (node: NbtNode, data: Int8Array) => {
		const before = node.data!;
		changes.push({ redo: () => setNumbers(node, data), undo: () => setNumbers(node, before) });
	};
	const setValue = (node: NbtNode, value: string) => {
		const before = node.value;
		changes.push({ redo: () => void (node.value = value), undo: () => void (node.value = before) });
	};

	const keep = alike(from, target.name) && !Object.keys(target.properties).length;
	const same = structure.palette.map((p) => p.name === from);
	if (!same.some(Boolean)) return undefined;
	const [w, , l] = structure.size;
	const isGone = (x: number, y: number, z: number) => {
		const n = structure.blocks[x + z * w + y * w * l];
		return n !== undefined && n >= 0 && same[n]!;
	};
	const nameIn = (entry: NbtNode) => String((child(entry, 'Name') ?? child(entry, 'id') ?? child(entry, 'name'))?.value ?? '').replace(/^minecraft:/, '');
	const swapPalette = (list: NbtNode | undefined) => {
		if (list?.children?.some((c) => nameIn(c) === from)) setChildren(list, list.children.map((c) => (nameIn(c) === from ? entryFor(c, target, keep) : c)));
	};
	/** What was in chests and on signs goes with the block, unless the new one has the same. */
	const dropData = (list: NbtNode | undefined, placeOf: (node: NbtNode) => [number, number, number]) => {
		const kept = keep ? undefined : list?.children?.filter((c) => !isGone(...placeOf(c)));
		if (kept && kept.length < list!.children!.length) setChildren(list!, kept);
	};
	const number = (node: NbtNode | undefined) => Number(node?.value ?? 0) || 0;

	if (kind === 'Structure') {
		const blocks = child(root, 'blocks')!;
		if (!keep) {
			let changed = false;
			const next = blocks.children!.map((b) => {
				if (!same[number(child(b, 'state'))] || !child(b, 'nbt')) return b;
				changed = true;
				const copy = clone(b);
				copy.children = copy.children!.filter((c) => c.key !== 'nbt');
				return copy;
			});
			if (changed) setChildren(blocks, next);
		}
		swapPalette(child(root, 'palette'));
		for (const palette of child(root, 'palettes')?.children ?? []) swapPalette(palette);
	} else if (kind === 'Bedrock structure') {
		const palette = under(root, 'structure', 'palette', 'default');
		const [, sy, sz] = structure.size;
		dropData(child(palette, 'block_position_data'), (c) => {
			const i = Number(c.key);
			return [Math.floor(i / sz / sy), Math.floor(i / sz) % sy, i % sz];
		});
		swapPalette(child(palette, 'block_palette'));
	} else if (kind === 'Litematica schematic') {
		for (const { node, at } of regionsOf(root)) {
			dropData(child(node, 'TileEntities'), (c) => ['x', 'y', 'z'].map((k, i) => number(child(c, k)) + at[i]!) as [number, number, number]);
			swapPalette(child(node, 'BlockStatePalette'));
		}
	} else {
		// Here the names point at the numbers, so two names that become one need the data written again.
		const top = child(root, 'Schematic') ?? root;
		const inside = child(top, 'Blocks');
		const palette = child(inside, 'Palette') ?? child(top, 'Palette')!;
		const data = child(inside, 'Data') ?? child(top, 'BlockData');
		if (!(data?.data instanceof Int8Array)) throw new Error('The blocks of this file cannot be read');
		dropData(child(inside, 'BlockEntities') ?? child(top, 'BlockEntities') ?? child(top, 'TileEntities'), (c) => {
			const pos = child(c, 'Pos');
			return (pos?.data ? Array.from(pos.data, Number) : (pos?.children ?? []).map(number)) as [number, number, number];
		});
		const next: string[] = [];
		const numbers = new Map<string, number>();
		const moved: number[] = [];
		for (const c of palette.children!) {
			const state = parseState(String(c.key));
			const key = state.name === from ? stateText(keep ? { name: target.name, properties: state.properties } : target) : String(c.key);
			if (!numbers.has(key)) numbers.set(key, next.push(key) - 1);
			moved[number(c)] = numbers.get(key)!;
		}
		const cells = new Int32Array(structure.blocks.length);
		varints(data.data, cells, moved);
		setData(data, packVarints(cells.map((n) => Math.max(0, n))));
		setChildren(palette, next.map((key, i) => withKey(make('int', String(i)), key, palette)));
		const most = child(top, 'PaletteMax');
		if (most) setValue(most, String(next.length));
	}
	return { redo: () => changes.forEach((c) => c.redo()), undo: () => [...changes].reverse().forEach((c) => c.undo()) };
}

import type { BlockState } from './structure';

/** What blocks look like without Minecraft's own pictures: a colour and a few boxes. */

export type Box = [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number];

const DYE: Record<string, number> = { white: 0xe9ecec, orange: 0xf07613, magenta: 0xbd44b3, light_blue: 0x3aafd9, yellow: 0xf8c527, lime: 0x70b919, pink: 0xed8dac, light_gray: 0x8e8e86, gray: 0x3e4447, cyan: 0x158991, purple: 0x792aac, blue: 0x35399d, brown: 0x724728, green: 0x546d1b, red: 0xa12722, black: 0x141519 };
/** The first that fits counts. */
const COLOURS: [RegExp, number][] = [
	[/water|bubble/, 0x3f76e4],
	[/lava|magma/, 0xd45a12],
	[/leaves|vine|lily|moss|azalea/, 0x4f8a2f],
	[/grass_block|short_grass|tall_grass|fern|sugar_cane|bamboo|cactus|kelp|seagrass|stem|sapling/, 0x6a9f3d],
	[/^tinted_glass/, 0x2b2530],
	[/glass/, 0xcfe6ea],
	[/dark_oak/, 0x42291a],
	[/pale_oak/, 0xe4dad5],
	[/spruce/, 0x73553a],
	[/birch/, 0xc0ae78],
	[/jungle/, 0xa07350],
	[/acacia/, 0xa85a32],
	[/mangrove/, 0x773631],
	[/cherry/, 0xe3b3ae],
	[/crimson/, 0x6b344b],
	[/warped/, 0x2b6963],
	[/oak|chest|barrel|crafting|bookshelf|lectern|loom|composter|ladder|note_block|jukebox/, 0xa2834f],
	[/deepslate/, 0x505054],
	[/blackstone|basalt|obsidian|coal_block|netherite/, 0x2a2430],
	[/red_sand/, 0xbe6621],
	[/end_stone/, 0xdcdf9e],
	[/sandstone|^sand|suspicious_sand/, 0xdbcfa3],
	[/nether_brick/, 0x2c1519],
	[/netherrack|nether_wart|redstone|tnt/, 0x8f2822],
	[/soul|mud(?!dy)/, 0x51402f],
	[/quartz|calcite|diorite|bone|snow|iron_block/, 0xe9e5dd],
	[/ice/, 0x91b7fd],
	[/prismarine/, 0x63a294],
	[/sea_lantern|glowstone|lantern|torch|lamp|froglight|candle/, 0xf3d48a],
	[/purpur|chorus|amethyst/, 0xa97aa9],
	[/gold/, 0xf6d03d],
	[/diamond/, 0x62ede4],
	[/emerald/, 0x2acb58],
	[/lapis/, 0x1f438c],
	[/oxidized/, 0x52a384],
	[/weathered/, 0x6c996e],
	[/exposed/, 0xa17e68],
	[/copper/, 0xc06b4f],
	[/granite/, 0x956756],
	[/terracotta/, 0x985e43],
	[/brick(?!s?_)|^brick/, 0x976253],
	[/dirt|podzol|farmland|mycelium|rooted/, 0x866043],
	[/pumpkin|jack/, 0xc67618],
	[/melon/, 0x6f9122],
	[/hay|wheat|sponge/, 0xc5a12b],
	[/slime/, 0x70c05c],
	[/honey/, 0xfbbb3b],
	[/clay/, 0xa0a6b3],
	[/tuff/, 0x6c6d66],
	[/stone|andesite|gravel|furnace|dispenser|dropper|observer|piston|anvil|hopper|cauldron|iron|bedrock|ore|rail|chain/, 0x7f7f7f],
	[/dandelion/, 0xffec4f],
	[/poppy|tulip|rose|mushroom/, 0xd02a21]
];

export function colourOf(name: string): number {
	const dye = /^(white|orange|magenta|light_blue|yellow|lime|pink|light_gray|gray|cyan|purple|blue|brown|green|red|black)_(wool|carpet|concrete|terracotta|glazed|stained|shulker|bed|candle|banner|wall_banner)/.exec(name);
	if (dye) return dye[2] === 'terracotta' ? mix(DYE[dye[1]!]!, 0x8f5a42, 0.45) : DYE[dye[1]!]!;
	const found = COLOURS.find(([test]) => test.test(name));
	if (found) return found[1];
	let hash = 7;
	for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
	return 0x606060 + ((hash & 0x3f) << 16) + (((hash >> 6) & 0x3f) << 8) + ((hash >> 12) & 0x3f);
}
const mix = (a: number, b: number, t: number) => [16, 8, 0].reduce((n, s) => n | (Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) << s), 0);

export const isClear = (name: string): boolean => /water|glass|^ice$|frosted_ice|slime_block|honey_block|nether_portal/.test(name);
export const FULL: Box = [0, 0, 0, 1, 1, 1];

export function boxesOf({ name, properties: p }: BlockState): Box[] {
	const px = (...b: Box): Box => b.map((n) => n / 16) as Box;
	if (/_slab$/.test(name)) return p.type === 'double' ? [FULL] : [p.type === 'top' || p['vertical_half'] === 'top' ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]];
	if (/_stairs$/.test(name)) {
		const top = p.half === 'top' || p.upside_down_bit === '1';
		const facing = p.facing ?? ['east', 'west', 'south', 'north'][Number(p.weirdo_direction)] ?? 'north';
		const half: Record<string, [number, number, number, number]> = { east: [0.5, 0, 1, 1], west: [0, 0, 0.5, 1], south: [0, 0.5, 1, 1], north: [0, 0, 1, 0.5] };
		const [x0, z0, x1, z1] = half[facing] ?? half.north!;
		return [top ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1], top ? [x0, 0, z0, x1, 0.5, z1] : [x0, 0.5, z0, x1, 1, z1]];
	}
	if (/carpet$|pressure_plate$|^lily_pad|rail$|redstone_wire|^repeater|^comparator|_carpet/.test(name)) return [px(0, 0, 0, 16, 1, 16)];
	if (name === 'snow') return [px(0, 0, 0, 16, 2 * (Number(p.layers) || 1), 16)];
	if (/_bed$/.test(name)) return [px(0, 0, 0, 16, 9, 16)];
	if (/chest$/.test(name)) return [px(1, 0, 1, 15, 14, 15)];
	if (/_fence$|_wall$|^(iron_bars|chain|end_rod|bamboo)$|pane$/.test(name)) {
		const [w, h] = /_wall$/.test(name) ? [4, 14] : /_fence$/.test(name) ? [6, 15] : [7, 15];
		const on = (side: string) => p[side] !== undefined && p[side] !== 'false' && p[side] !== 'none';
		const out: Box[] = [px(w, 0, w, 16 - w, 16, 16 - w)];
		if (on('north')) out.push(px(7, 0, 0, 9, h, w));
		if (on('south')) out.push(px(7, 0, 16 - w, 9, h, 16));
		if (on('west')) out.push(px(0, 0, 7, w, h, 9));
		if (on('east')) out.push(px(16 - w, 0, 7, 16, h, 9));
		return out;
	}
	if (/_door$|_trapdoor$|_fence_gate$|ladder|wall_sign|vine/.test(name)) {
		const open = p.open === 'true';
		if (/_trapdoor$/.test(name) && !open) return [p.half === 'top' ? px(0, 13, 0, 16, 16, 16) : px(0, 0, 0, 16, 3, 16)];
		const turned = open && /_door$/.test(name) ? { north: 'east', east: 'south', south: 'west', west: 'north' }[p.facing ?? 'north'] : p.facing;
		const flat: Record<string, Box> = { north: px(0, 0, 13, 16, 16, 16), south: px(0, 0, 0, 16, 16, 3), west: px(13, 0, 0, 16, 16, 16), east: px(0, 0, 0, 3, 16, 16) };
		return [flat[turned ?? 'north'] ?? flat.north!];
	}
	if (/torch$|lantern$|candle$|_sign$|button$|lever|skull|_head$|flower_pot|pickle|amethyst_(bud|cluster)/.test(name) && !/sea_lantern|jack/.test(name)) return [px(6, 0, 6, 10, 10, 10)];
	if (/sapling|^(short_grass|tall_grass|grass|fern|large_fern|dead_bush|dandelion|poppy|cobweb|wheat|carrots|potatoes|beetroots|sugar_cane|seagrass|tall_seagrass|kelp|kelp_plant|sunflower|lilac|peony|rose_bush|cornflower|allium|azure_bluet|oxeye_daisy|blue_orchid|sweet_berry_bush|nether_wart)$|tulip|_mushroom$|_roots$|_fungus$|_stem$(?<!mushroom_stem)(?<!crimson_stem)(?<!warped_stem)|coral(_fan)?$/.test(name)) return [px(5, 0, 5, 11, 12, 11)];
	if (/water|lava/.test(name)) return [px(0, 0, 0, 16, 15, 16)];
	return [FULL];
}

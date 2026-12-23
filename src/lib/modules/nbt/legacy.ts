import type { BlockState } from './structure';

/** Blocks by their number, from before Minecraft 1.13. */
const NAMES =
	'air stone grass_block dirt cobblestone oak_planks oak_sapling bedrock water water lava lava sand gravel gold_ore iron_ore coal_ore oak_log oak_leaves sponge glass lapis_ore lapis_block dispenser sandstone note_block red_bed powered_rail detector_rail sticky_piston cobweb short_grass dead_bush piston piston_head white_wool moving_piston dandelion poppy brown_mushroom red_mushroom gold_block iron_block smooth_stone smooth_stone_slab bricks tnt bookshelf mossy_cobblestone obsidian torch fire spawner oak_stairs chest redstone_wire diamond_ore diamond_block crafting_table wheat farmland furnace furnace oak_sign oak_door ladder rail cobblestone_stairs oak_wall_sign lever stone_pressure_plate iron_door oak_pressure_plate redstone_ore redstone_ore redstone_torch redstone_torch stone_button snow ice snow_block cactus clay sugar_cane jukebox oak_fence carved_pumpkin netherrack soul_sand glowstone nether_portal jack_o_lantern cake repeater repeater white_stained_glass oak_trapdoor stone stone_bricks brown_mushroom_block red_mushroom_block iron_bars glass_pane melon pumpkin_stem melon_stem vine oak_fence_gate brick_stairs stone_brick_stairs mycelium lily_pad nether_bricks nether_brick_fence nether_brick_stairs nether_wart enchanting_table brewing_stand cauldron end_portal end_portal_frame end_stone dragon_egg redstone_lamp redstone_lamp oak_planks oak_slab cocoa sandstone_stairs emerald_ore ender_chest tripwire_hook tripwire emerald_block spruce_stairs birch_stairs jungle_stairs command_block beacon cobblestone_wall flower_pot carrots potatoes oak_button skeleton_skull anvil trapped_chest light_weighted_pressure_plate heavy_weighted_pressure_plate comparator comparator daylight_detector redstone_block nether_quartz_ore hopper quartz_block quartz_stairs activator_rail dropper white_terracotta white_stained_glass_pane acacia_leaves acacia_log acacia_stairs dark_oak_stairs slime_block barrier iron_trapdoor prismarine sea_lantern hay_block white_carpet terracotta coal_block packed_ice sunflower white_banner white_wall_banner daylight_detector red_sandstone red_sandstone_stairs red_sandstone red_sandstone_slab spruce_fence_gate birch_fence_gate jungle_fence_gate dark_oak_fence_gate acacia_fence_gate spruce_fence birch_fence jungle_fence dark_oak_fence acacia_fence spruce_door birch_door jungle_door acacia_door dark_oak_door end_rod chorus_plant chorus_flower purpur_block purpur_pillar purpur_stairs purpur_block purpur_slab end_stone_bricks beetroots dirt_path end_gateway repeating_command_block chain_command_block frosted_ice magma_block nether_wart_block red_nether_bricks bone_block structure_void observer'.split(
		' '
	);
export const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'];
const SLABS = ['smooth_stone', 'sandstone', 'oak', 'cobblestone', 'brick', 'stone_brick', 'nether_brick', 'quartz'];
const STONES = ['stone', 'granite', 'polished_granite', 'diorite', 'polished_diorite', 'andesite', 'polished_andesite'];

export function LEGACY(id: number, data: number): BlockState {
	if (id >= 219 && id <= 234) return { name: `${DYES[id - 219]}_shulker_box`, properties: {} };
	if (id >= 235 && id <= 250) return { name: `${DYES[id - 235]}_glazed_terracotta`, properties: {} };
	let name = { 251: 'white_concrete', 252: 'white_concrete_powder', 255: 'structure_block' }[id] ?? NAMES[id] ?? 'stone';
	const properties: Record<string, string> = {};
	if (name.startsWith('white_') && !name.includes('banner')) name = name.replace('white', DYES[data]!);
	else if (id === 1) name = STONES[data] ?? name;
	else if (id === 5 || id === 6 || id === 125) name = name.replace('oak', WOODS[data & 7] ?? 'oak');
	else if (id === 17 || id === 162) {
		name = name.replace(/oak|acacia/, WOODS[(data & 3) + (id === 162 ? 4 : 0)] ?? 'oak');
		properties.axis = ['y', 'x', 'z', 'y'][data >> 2]!;
	} else if (id === 18 || id === 161) name = name.replace(/oak|acacia/, WOODS[(data & 3) + (id === 161 ? 4 : 0)] ?? 'oak');
	else if (id === 44 || id === 126) {
		name = `${(id === 44 ? SLABS : WOODS)[data & 7] ?? 'oak'}_slab`;
		properties.type = data & 8 ? 'top' : 'bottom';
	} else if (id === 98) name = ['stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks'][data & 3]!;
	else if (name.endsWith('_slab')) properties.type = data & 8 ? 'top' : 'bottom';
	else if (name.endsWith('_stairs')) Object.assign(properties, { facing: ['east', 'west', 'south', 'north'][data & 3], half: data & 4 ? 'top' : 'bottom', shape: 'straight' });
	else if (id === 78) properties.layers = String((data & 7) + 1);
	return { name, properties };
}

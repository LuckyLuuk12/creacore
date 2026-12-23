/** Names of the things in Minecraft Java Edition 26.3, for suggestions. Anything else can be typed too. */
export type IdKind = 'item' | 'block' | 'entity' | 'effect' | 'enchantment' | 'biome' | 'itemTag';

let lists: Promise<Record<IdKind, string[]>> | undefined;
export function gameIds(): Promise<Record<IdKind, string[]>> {
	return (lists ??= import('./ids.json').then(({ default: raw }) => {
		const split = (text: string) => text.split(' ');
		const both = split(raw.both);
		return {
			item: [...both, ...split(raw.item)].sort(),
			block: [...both, ...split(raw.block)].sort(),
			entity: split(raw.entity),
			effect: split(raw.effect),
			enchantment: split(raw.enchantment),
			biome: split(raw.biome),
			itemTag: split(raw.itemTag)
		};
	}));
}

/** `minecraft:oak_planks` as "Oak planks"; `#minecraft:logs` as "Any of logs". */
export function wordsOf(id: string): string {
	const tag = id.startsWith('#');
	const name = id.replace(/^#/, '').replace(/^[^:]*:/, '').split('/').at(-1)!.replace(/_/g, ' ');
	return tag ? `Any of ${name}` : name.charAt(0).toUpperCase() + name.slice(1);
}
export const withSpace = (id: string): string => (/:/.test(id) ? id : id.startsWith('#') ? `#minecraft:${id.slice(1)}` : `minecraft:${id}`);
export const withoutSpace = (id: string): string => id.replace(/^(#?)minecraft:/, '$1');

import type { Application } from '#lib/app/application.svelte.ts';
import type { QuickPickItem } from '#lib/core/quickinput/quick-input-service.ts';
import { gameIds, withSpace, wordsOf, type IdKind } from './ids';
import { indexOf } from './pack';

interface Options {
	placeholder: string;
	tags?: boolean;
	/** Loot tables too, as `table:ns:name`. */
	tables?: boolean;
	/** An entry that gives nothing. */
	nothing?: string;
	root?: string;
}

/** Asks for an item, and gives its full name; tags start with `#`. Any name can be typed. */
export async function pickItem(app: Application, options: Options): Promise<string | undefined> {
	const [ids, pack] = await Promise.all([gameIds(), options.root ? indexOf(options.root).catch(() => undefined) : undefined]);
	const own = [...(pack?.files.values() ?? [])];
	const items: QuickPickItem[] = [
		...(options.nothing ? [{ id: '-', label: options.nothing }] : []),
		...(options.tables ? own.filter((r) => r.kind === 'loot_table').map((r) => ({ id: `table:${r.id}`, label: r.id, description: 'loot table of this pack' })) : []),
		...(options.tags ? own.filter((r) => r.kind === 'tag' && r.of === 'item').map((r) => ({ id: `#${r.id}`, label: `#${r.id}`, description: 'tag of this pack' })) : []),
		...ids.item.map((i) => ({ id: `minecraft:${i}`, label: wordsOf(i), description: i })),
		...(options.tags ? ids.itemTag.map((t) => ({ id: `#minecraft:${t}`, label: `#${t}`, description: wordsOf(`#${t}`) })) : [])
	];
	const picked = await app.quickInput.show({
		placeholder: options.placeholder,
		matchOnDescription: true,
		items: (value) => {
			const typed = value.trim().toLowerCase();
			const free = /^#?([a-z0-9_.-]+:)?[a-z0-9_./-]+$/.test(typed) && (options.tags || !typed.startsWith('#')) && !items.some((i) => withSpace(typed) === i.id);
			// Items of mods and newer versions are not in the list.
			return { items: free && typed.includes(':') ? [{ id: withSpace(typed), label: typed, description: 'as typed' }, ...items] : items, query: value, emptyMessage: 'Not in the list. Type its full name, such as mod:item.' };
		}
	});
	return picked ? (picked.id === '-' ? '' : picked.id) : undefined;
}

const DIMENSIONS = ['overworld', 'the_nether', 'the_end'];
interface NameOptions {
	placeholder: string;
	/** `item`, `block`, `entity`, `function`, `worldgen/biome` and so on: what tags are of, or what a file of a pack is. */
	of: string;
	tags?: boolean;
	nothing?: string;
	root?: string;
	/** Already chosen: not offered again. */
	except?: string[];
}
const GAME_OF: Record<string, IdKind> = { item: 'item', block: 'block', entity: 'entity', entity_type: 'entity', enchantment: 'enchantment', biome: 'biome', 'worldgen/biome': 'biome' };

/** Asks for the name of something of the game or the pack. Any full name can be typed. */
export async function pickName(app: Application, options: NameOptions): Promise<string | undefined> {
	const { of } = options;
	const [ids, pack] = await Promise.all([gameIds(), options.root ? indexOf(options.root).catch(() => undefined) : undefined]);
	const own = [...(pack?.files.values() ?? [])];
	const folder = of === 'entity' ? 'entity_type' : of === 'biome' ? 'worldgen/biome' : of;
	const game = of === 'dimension' ? DIMENSIONS : GAME_OF[of] ? ids[GAME_OF[of]] : [];
	const except = new Set(options.except?.map(withSpace));
	const items: QuickPickItem[] = [
		...(options.nothing ? [{ id: '-', label: options.nothing }] : []),
		...own.filter((r) => r.kind === of).map((r) => ({ id: r.id, label: r.id, description: 'in this pack' })),
		...(options.tags ? own.filter((r) => r.kind === 'tag' && r.of === folder).map((r) => ({ id: `#${r.id}`, label: `#${r.id}`, description: 'tag of this pack' })) : []),
		...game.map((i) => ({ id: `minecraft:${i}`, label: wordsOf(i), description: i })),
		...(options.tags && of === 'item' ? ids.itemTag.map((t) => ({ id: `#minecraft:${t}`, label: `#${t}`, description: wordsOf(`#${t}`) })) : [])
	].filter((i) => !except.has(i.id));
	const picked = await app.quickInput.show({
		placeholder: options.placeholder,
		matchOnDescription: true,
		items: (value) => {
			const typed = value.trim().toLowerCase();
			const free = /^#?[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(typed) && (options.tags || !typed.startsWith('#')) && !items.some((i) => typed === i.id);
			return { items: free ? [{ id: typed, label: typed, description: 'as typed' }, ...items] : items, query: value, emptyMessage: 'Not in the list. Type its full name, such as minecraft:name.' };
		}
	});
	return picked ? (picked.id === '-' ? '' : picked.id) : undefined;
}

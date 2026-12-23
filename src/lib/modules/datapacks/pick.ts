import type { Application } from '#lib/app/application.svelte.ts';
import type { QuickPickItem } from '#lib/core/quickinput/quick-input-service.ts';
import { gameIds, withSpace, wordsOf } from './ids';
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

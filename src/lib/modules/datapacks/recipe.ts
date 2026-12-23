import { withSpace } from './ids';

/** Recipes as Minecraft writes them, in the ways of all versions since 1.13. */
export type Json = Record<string, unknown>;
/** Items that all will do; tags start with `#`. Empty for nothing. */
export type Ingredient = string[];

export type RecipeType = 'crafting_shaped' | 'crafting_shapeless' | 'smelting' | 'blasting' | 'smoking' | 'campfire_cooking' | 'stonecutting' | 'smithing_transform';
export const RECIPE_TYPES: Record<RecipeType, string> = {
	crafting_shaped: 'Crafting, in this shape',
	crafting_shapeless: 'Crafting, in any order',
	smelting: 'Furnace',
	blasting: 'Blast furnace',
	smoking: 'Smoker',
	campfire_cooking: 'Campfire',
	stonecutting: 'Stonecutter',
	smithing_transform: 'Smithing table'
};
export const isCooking = (type: string): boolean => ['smelting', 'blasting', 'smoking', 'campfire_cooking'].includes(type);

export interface Recipe {
	type: RecipeType;
	/** Nine places for crafting; one for cooking and cutting; template, base and addition for smithing. */
	slots: Ingredient[];
	result: string;
	count: number;
	time?: number;
	experience?: number;
	group: string;
}

export const typeOf = (json: Json): string => String(json.type ?? '').replace(/^minecraft:/, '');
export const canShow = (json: Json): boolean => typeOf(json) in RECIPE_TYPES;
/** How many places a type has. */
export const slotsOf = (type: RecipeType): number => (type.startsWith('crafting') ? 9 : type === 'smithing_transform' ? 3 : 1);
const COOKING_TIME: Record<string, number> = { smelting: 200, blasting: 100, smoking: 100, campfire_cooking: 600 };

function readIngredient(value: unknown): Ingredient {
	if (typeof value === 'string') return [value];
	if (Array.isArray(value)) return value.flatMap(readIngredient);
	const v = value as { item?: unknown; tag?: unknown } | null;
	if (typeof v?.item === 'string') return [v.item];
	return typeof v?.tag === 'string' ? [`#${v.tag}`] : [];
}
/** Before 1.21.2 ingredients were objects, `{"item": …}`. */
const isOldIngredient = (value: unknown): boolean => (Array.isArray(value) ? value.some(isOldIngredient) : !!value && typeof value === 'object');
const ingredientsIn = (json: Json): unknown[] => [...Object.values((json.key as Json | undefined) ?? {}), ...((json.ingredients as unknown[] | undefined) ?? []), json.ingredient, json.template, json.base, json.addition].filter((v) => v !== undefined && !(Array.isArray(v) && !v.length));

export interface Style {
	/** `{"item": …}` instead of the name alone. */
	oldIngredients: boolean;
	/** `{"item": …}` as result, as before 1.20.5, and only its name for cooking and cutting. */
	oldResult: boolean;
}
export const styleFor = (format: number): Style => ({ oldIngredients: format < 57, oldResult: format < 41 });
/** The way a file is written, else that of its pack. */
export function styleOf(json: Json, format: number): Style {
	const style = styleFor(format);
	const used = ingredientsIn(json);
	if (used.length) style.oldIngredients = used.some(isOldIngredient);
	const { result } = json;
	if (typeof result === 'string') style.oldResult = true;
	else if (result && typeof result === 'object') style.oldResult = 'item' in result;
	return style;
}

export function readRecipe(json: Json): Recipe {
	const type = typeOf(json) as RecipeType;
	const slots: Ingredient[] = Array.from({ length: slotsOf(type) }, () => []);
	if (type === 'crafting_shaped') {
		const key = (json.key ?? {}) as Json;
		const rows = Array.isArray(json.pattern) ? (json.pattern as unknown[]).slice(0, 3).map(String) : [];
		rows.forEach((row, y) => [...row].slice(0, 3).forEach((c, x) => c !== ' ' && (slots[y * 3 + x] = readIngredient(key[c]))));
	} else if (type === 'crafting_shapeless') ((json.ingredients as unknown[] | undefined) ?? []).slice(0, 9).forEach((v, i) => (slots[i] = readIngredient(v)));
	else if (type === 'smithing_transform') ['template', 'base', 'addition'].forEach((k, i) => (slots[i] = readIngredient(json[k])));
	else slots[0] = readIngredient(json.ingredient);
	const r = json.result as string | { item?: string; id?: string; count?: number } | undefined;
	const number = (v: unknown) => (typeof v === 'number' ? v : undefined);
	return {
		type,
		slots,
		result: typeof r === 'string' ? r : (r?.id ?? r?.item ?? ''),
		count: number(typeof r === 'object' ? r?.count : json.count) ?? 1,
		...(isCooking(type) && { time: number(json.cookingtime) ?? COOKING_TIME[type]!, experience: number(json.experience) ?? 0 }),
		group: String(json.group ?? '')
	};
}

const same = (a: Ingredient, b: Ingredient) => a.length === b.length && a.every((v, i) => withSpace(v) === withSpace(b[i]!));

/** The file with this recipe in it. What is not shown, such as components of the result, stays. */
export function writeRecipe(before: Json, recipe: Recipe, style: Style): Json {
	const { type, slots, group } = recipe;
	const { type: _t, group: _g, key: _k, pattern: _p, ingredients: _is, ingredient: _i, template: _tm, base: _b, addition: _a, result: _r, count: _c, cookingtime: _ct, experience: _e, ...rest } = before;
	// The kinds of crafting and cooking have other categories.
	const family = (t: string) => (isCooking(t) ? 'cooking' : t.startsWith('crafting') ? 'crafting' : t);
	if (family(typeOf(before)) !== family(type)) delete rest.category;
	const one = (v: string): unknown => (style.oldIngredients ? (v.startsWith('#') ? { tag: withSpace(v).slice(1) } : { item: withSpace(v) }) : withSpace(v));
	const write = (v: Ingredient): unknown => (v.length === 1 ? one(v[0]!) : v.map(one));
	const out: Json = { type: `minecraft:${type}`, ...rest, ...(group && { group }) };
	if (type === 'crafting_shaped') {
		const oldKey = Object.entries((before.key ?? {}) as Json).map(([symbol, v]) => ({ symbol, items: readIngredient(v) }));
		const key = new Map<string, Ingredient>();
		const symbolOf = (items: Ingredient): string => {
			for (const [symbol, known] of key) if (same(known, items)) return symbol;
			const old = oldKey.find((k) => same(k.items, items) && !key.has(k.symbol));
			const letters = [...(items[0]!.split(/[:/]/).at(-1)!.replace(/[^a-z]/g, '') + 'abcdefghijklmnopqrstuvwxyz').toUpperCase()];
			// A symbol that an ingredient further on has now is not taken from it.
			const symbol = old?.symbol ?? letters.find((l) => !key.has(l) && !oldKey.some((k) => k.symbol === l && slots.some((s) => same(s, k.items)))) ?? '#';
			key.set(symbol, items);
			return symbol;
		};
		const rows = [0, 1, 2].map((y) => [0, 1, 2].map((x) => (slots[y * 3 + x]!.length ? symbolOf(slots[y * 3 + x]!) : ' ')).join(''));
		while (rows.length && !rows[0]!.trim()) rows.shift();
		while (rows.length && !rows.at(-1)!.trim()) rows.pop();
		const left = Math.min(3, ...rows.map((r) => r.search(/\S/)).filter((n) => n >= 0));
		const right = Math.max(0, ...rows.map((r) => r.trimEnd().length));
		out.key = Object.fromEntries([...key].map(([symbol, v]) => [symbol, write(v)]));
		out.pattern = rows.map((r) => r.slice(left, right));
	} else if (type === 'crafting_shapeless') out.ingredients = slots.filter((s) => s.length).map(write);
	else if (type === 'smithing_transform') ['template', 'base', 'addition'].forEach((k, i) => slots[i]!.length && (out[k] = write(slots[i]!)));
	else out.ingredient = write(slots[0]!);

	const old = typeof before.result === 'object' && before.result ? (before.result as Json) : {};
	const { id: _id, item: _item, count: oldCount, ...extra } = old;
	const id = recipe.result && withSpace(recipe.result);
	if (style.oldResult && (isCooking(type) || type === 'stonecutting')) {
		out.result = id;
		if (type === 'stonecutting') out.count = recipe.count;
	} else {
		// Components belong to the item that they were given to.
		const kept = withSpace(String(_id ?? _item ?? '')) === id ? extra : {};
		out.result = { [style.oldResult ? 'item' : 'id']: id, ...((recipe.count !== 1 || oldCount !== undefined) && { count: recipe.count }), ...kept };
	}
	if (isCooking(type)) {
		out.experience = recipe.experience ?? 0;
		out.cookingtime = recipe.time ?? COOKING_TIME[type]!;
	}
	return out;
}

/** The same recipe of another type, with what fits in it. */
export function changeType(recipe: Recipe, type: RecipeType): Recipe {
	const slots: Ingredient[] = Array.from({ length: slotsOf(type) }, () => []);
	const from = recipe.type.startsWith('crafting') && type.startsWith('crafting') ? recipe.slots : recipe.slots.filter((s) => s.length);
	from.slice(0, slots.length).forEach((s, i) => (slots[i] = s));
	return { ...recipe, type, slots, time: isCooking(type) ? COOKING_TIME[type]! : undefined, experience: isCooking(type) ? (recipe.experience ?? 0.1) : undefined };
}

/** What still has to be done before the game takes it. */
export function problemsOf(recipe: Recipe): string[] {
	const out: string[] = [];
	if (recipe.type === 'smithing_transform' ? recipe.slots.some((s) => !s.length) : !recipe.slots.some((s) => s.length)) out.push('Choose what goes in.');
	if (!recipe.result) out.push('Choose what comes out.');
	return out;
}

/** JSON with the layout that the text had. */
export function layout(text: string, json: unknown): string {
	const indent = /^\s*[{[]\r?\n([ \t]+)\S/.exec(text)?.[1] ?? '  ';
	const out = JSON.stringify(json, null, indent) + (/\n\s*$/.test(text) || !text.trim() ? '\n' : '');
	return text.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out;
}

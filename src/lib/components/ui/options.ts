export type Choice = string | number | boolean | undefined;

/** One line of a dropdown. */
export interface Option<T extends Choice = string> {
	value: T;
	label: string;
	/** Options with the same group stand together under its name. */
	group?: string;
	disabled?: boolean;
	/** A dot in this color before the text. */
	color?: string;
	/** The text in this font. */
	font?: string;
}

export interface OptionGroup<T extends Choice = string> {
	name?: string;
	options: { option: Option<T>; key: string }[];
}

/** Options in the order given, with neighbors of the same group together. */
export function groupOptions<T extends Choice>(options: readonly Option<T>[]): OptionGroup<T>[] {
	const out: OptionGroup<T>[] = [];
	options.forEach((option, i) => {
		let group = out.at(-1);
		if (!group || group.name !== option.group) out.push((group = { name: option.group, options: [] }));
		group.options.push({ option, key: String(i) });
	});
	return out;
}

/** Options out of plain texts: `choices(['a', 'b'])`, or `choices({ a: 'First', b: 'Second' })`. */
export function choices<T extends string>(from: readonly T[] | Readonly<Record<T, string>>): Option<T>[] {
	return Array.isArray(from) ? from.map((value: T) => ({ value, label: value })) : (Object.entries(from) as [T, string][]).map(([value, label]) => ({ value, label }));
}

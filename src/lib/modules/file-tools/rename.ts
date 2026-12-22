/** Renaming many files at once: the new names, and the order to rename in. */

export interface RenameRule {
	/** Text to look for in the name (without its extension). Empty: nothing is replaced. */
	find: string;
	regex: boolean;
	matchCase: boolean;
	replace: string;
	/** The new name: `{name}`, `{n}` or `{n:3}` (a number with at least 3 digits), `{date}`, `{folder}`. */
	pattern: string;
	start: number;
	letters: 'keep' | 'lower' | 'upper' | 'title';
	extension: 'keep' | 'lower' | 'upper';
}
export const DEFAULT_RULE: RenameRule = { find: '', regex: false, matchCase: false, replace: '', pattern: '{name}', start: 1, letters: 'keep', extension: 'keep' };

export interface RenameItem {
	/** Folder with its separator at the end. */
	dir: string;
	name: string;
	isDir?: boolean;
	modified?: number;
}
export interface PlannedName {
	name: string;
	error?: string;
}

function splitName(item: RenameItem): [string, string] {
	const dot = item.isDir ? -1 : item.name.lastIndexOf('.');
	return dot > 0 ? [item.name.slice(0, dot), item.name.slice(dot)] : [item.name, ''];
}
const isoDate = (ms?: number) => {
	if (!ms) return '';
	const d = new Date(ms);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The search as a regular expression; throws for an invalid one. */
export function finder(rule: RenameRule): RegExp | undefined {
	if (!rule.find) return undefined;
	return new RegExp(rule.regex ? rule.find : rule.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), rule.matchCase ? 'gu' : 'giu');
}

function problem(name: string): string | undefined {
	if (!name.trim() || name === '.' || name === '..') return 'The name would be empty';
	// eslint-disable-next-line no-control-regex
	if (/[\\/:*?"<>|\x00-\x1f]/.test(name)) return 'Not allowed in a name: \\ / : * ? " < > |';
	if (/[. ]$/.test(name)) return 'A name cannot end with a dot or space';
	if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) return 'Windows reserves this name';
	return new TextEncoder().encode(name).length > 255 ? 'The name is too long' : undefined;
}

/**
 * The new name of each item. `taken` holds the names in each folder, so a
 * name that another file keeps is reported.
 */
export function planNames(items: readonly RenameItem[], rule: RenameRule, taken: ReadonlyMap<string, readonly string[]>): PlannedName[] {
	const find = finder(rule);
	const out: PlannedName[] = items.map((item, i) => {
		const [stem, ext] = splitName(item);
		let base = find ? (rule.regex ? stem.replace(find, rule.replace) : stem.replace(find, () => rule.replace)) : stem;
		if (rule.letters === 'lower') base = base.toLowerCase();
		else if (rule.letters === 'upper') base = base.toUpperCase();
		else if (rule.letters === 'title') base = base.toLowerCase().replace(/(^|[\s_-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
		const folder = item.dir.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? '';
		const name = (rule.pattern || '{name}').replace(/\{(name|n|date|folder)(?::(\d))?\}/g, (_, key: string, digits?: string) =>
			key === 'name' ? base : key === 'n' ? String(rule.start + i).padStart(Number(digits ?? 1), '0') : key === 'date' ? isoDate(item.modified) : folder
		);
		const full = name + (rule.extension === 'lower' ? ext.toLowerCase() : rule.extension === 'upper' ? ext.toUpperCase() : ext);
		return { name: full, error: problem(full) };
	});
	const key = (dir: string, name: string) => `${dir}\n${name}`.toLowerCase();
	const moving = new Set(items.map((it) => key(it.dir, it.name)));
	const wanted = new Map<string, number>();
	items.forEach((it, i) => {
		const k = key(it.dir, out[i]!.name);
		wanted.set(k, (wanted.get(k) ?? 0) + 1);
	});
	const kept = new Set([...taken].flatMap(([dir, names]) => names.map((n) => key(dir, n))).filter((k) => !moving.has(k)));
	items.forEach((it, i) => {
		const k = key(it.dir, out[i]!.name);
		out[i]!.error ??= wanted.get(k)! > 1 ? 'Two files would get this name' : kept.has(k) ? 'This name is already used' : undefined;
	});
	return out;
}

/**
 * The renames in an order in which no step meets a name that is still in
 * use. Files that swap names go through a temporary one.
 */
export function renameSteps(pairs: readonly { from: string; to: string }[], temporary: (path: string) => string): { from: string; to: string }[] {
	const low = (s: string) => s.toLowerCase();
	const waiting = new Map(pairs.filter((p) => p.from !== p.to).map((p) => [low(p.from), { ...p }]));
	const steps: { from: string; to: string }[] = [];
	while (waiting.size) {
		let moved = false;
		for (const [key, pair] of [...waiting]) {
			if (low(pair.to) !== key && waiting.has(low(pair.to))) continue;
			steps.push(pair);
			waiting.delete(key);
			moved = true;
		}
		if (moved) continue;
		// Only circles are left: step one file aside.
		const [key, pair] = waiting.entries().next().value!;
		const aside = temporary(pair.from);
		steps.push({ from: pair.from, to: aside });
		waiting.delete(key);
		waiting.set(low(aside), { from: aside, to: pair.to });
	}
	return steps;
}

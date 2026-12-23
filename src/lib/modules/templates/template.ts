/**
 * The format of project templates: a folder with files and, if it wants a
 * form, a `creacore-template.json` that describes it. See
 * docs/decisions/0064-project-templates.md.
 */

export const MANIFEST = 'creacore-template.json';

export interface Option {
	value: string;
	label: string;
}
export interface TemplateField {
	id: string;
	label: string;
	type: 'text' | 'choice' | 'boolean' | 'version';
	/** May use fields above it: `com.example.{{name.snake}}`. */
	default: string;
	help?: string;
	required: boolean;
	pattern?: RegExp;
	/** What to say when the text does not fit the pattern. */
	message?: string;
	/** For `choice`, and for `version` until the list is looked up. */
	options: Option[];
	/** Where a `version` gets its list. */
	source?: string;
	/** The oldest version to offer. */
	min?: string;
	/** Only asked for when this holds. */
	when?: string;
}
/** A text, the first case that holds, or the newest version of something. */
export type Value = string | { when?: string; value: string }[] | { latest: string; for?: string; otherwise: Value };
export interface TemplateCommand {
	run: string;
	/** On Windows, when it differs. */
	windows?: string;
	label?: string;
	when?: string;
	/** Not turned on by itself. */
	optional?: boolean;
}
export interface TemplateIcon {
	path: string;
	size: number;
	/** `mark` leaves out the background. */
	shape: 'tile' | 'mark';
	when?: string;
}
export interface Manifest {
	name: string;
	description: string;
	category: string;
	icon?: string;
	fields: TemplateField[];
	values: Record<string, Value>;
	/** Files (globs) that only come along when something holds. */
	only: Record<string, string>;
	/** Files (globs) whose text is copied as it is. */
	plain: string[];
	icons: TemplateIcon[];
	/** Pieces that CreaCore has: `gradle-wrapper`. */
	include: string[];
	commands: TemplateCommand[];
	/** The name of the folder. */
	folder: string;
	/** The file to show first. */
	open?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Reads a manifest. Says what is wrong in words for the person who writes it. */
export function parseManifest(text: string): Manifest {
	let data: unknown;
	try {
		data = JSON.parse(text.replace(/^\uFEFF/, ''));
	} catch (error) {
		throw new Error(`${MANIFEST} is not valid JSON: ${(error as Error).message}`);
	}
	if (!isObject(data)) throw new Error(`${MANIFEST} has to be an object.`);
	const wrong = (what: string): never => {
		throw new Error(`${MANIFEST}: ${what}`);
	};
	const str = (o: Record<string, unknown>, key: string, where = ''): string | undefined => {
		const v = o[key];
		if (v === undefined) return undefined;
		return typeof v === 'string' ? v : wrong(`${where}"${key}" has to be a text.`);
	};
	const list = (key: string): unknown[] => {
		const v = (data as Record<string, unknown>)[key];
		if (v === undefined) return [];
		return Array.isArray(v) ? v : wrong(`"${key}" has to be a list.`);
	};
	const texts = (key: string): string[] => list(key).map((v) => (typeof v === 'string' ? v : wrong(`"${key}" has to be a list of texts.`)));

	const known = new Set<string>();
	const fields = list('fields').map((f, i): TemplateField => {
		if (!isObject(f)) return wrong(`field ${i + 1} has to be an object.`);
		const id = str(f, 'id') ?? '';
		if (!/^[A-Za-z]\w*$/.test(id)) wrong(`field ${i + 1} needs an "id" of letters and digits.`);
		if (known.has(id) || id === 'else') wrong(`"${id}" cannot be used as an id, or is used twice.`);
		known.add(id);
		const at = `field "${id}": `;
		const type = (str(f, 'type', at) ?? 'text') as TemplateField['type'];
		if (!['text', 'choice', 'boolean', 'version'].includes(type)) wrong(`${at}"type" is text, choice, boolean or version.`);
		const options = (Array.isArray(f.options) ? f.options : []).map((o): Option => {
			if (typeof o === 'string') return { value: o, label: o };
			if (isObject(o) && typeof o.value === 'string') return { value: o.value, label: typeof o.label === 'string' ? o.label : o.value };
			return wrong(`${at}every option is a text, or has a "value" and a "label".`);
		});
		if (type === 'choice' && !options.length) wrong(`${at}a choice needs "options".`);
		const source = str(f, 'source', at);
		if (type === 'version' && !source && !options.length) wrong(`${at}a version needs a "source" or "options".`);
		let pattern: RegExp | undefined;
		const raw = str(f, 'pattern', at);
		if (raw !== undefined) {
			try {
				pattern = new RegExp(`^(?:${raw})$`, 'u');
			} catch {
				wrong(`${at}"pattern" is not a valid regular expression.`);
			}
		}
		const first = f.default === undefined ? (type === 'boolean' ? 'false' : (options[0]?.value ?? '')) : String(f.default);
		return { id, label: str(f, 'label', at) ?? id, type, default: first, help: str(f, 'help', at), required: f.required !== false && type !== 'boolean', pattern, message: str(f, 'message', at), options, source, min: str(f, 'min', at), when: str(f, 'when', at) };
	});
	if (!known.has('name')) fields.unshift({ id: 'name', label: 'Name', type: 'text', default: 'my-project', required: true, options: [] });

	const value = (v: unknown, at: string): Value => {
		if (typeof v === 'string') return v;
		if (Array.isArray(v)) return v.map((c) => (isObject(c) && typeof c.value === 'string' ? { when: str(c, 'when', at), value: c.value } : wrong(`${at}every case needs a "value".`)));
		if (isObject(v) && typeof v.latest === 'string') return { latest: v.latest, for: str(v, 'for', at), otherwise: value(v.otherwise ?? '', at) };
		return wrong(`${at}has to be a text, a list of cases or a "latest".`);
	};
	const map = (key: string): [string, unknown][] => {
		const v = (data as Record<string, unknown>)[key];
		if (v === undefined) return [];
		return isObject(v) ? Object.entries(v) : wrong(`"${key}" has to be an object.`);
	};
	const values = map('values').map(([id, v]): [string, Value] => {
		if (!/^[A-Za-z]\w*$/.test(id) || known.has(id)) wrong(`"${id}" in "values" is no usable name, or is a field already.`);
		return [id, value(v, `value "${id}": `)];
	});
	const icons = list('icons').map((v): TemplateIcon => {
		const o = typeof v === 'string' ? { path: v } : v;
		if (!isObject(o) || typeof o.path !== 'string') return wrong('every icon needs a "path".');
		const named = /(\d+)x\1(@2x)?/.exec(o.path);
		const size = typeof o.size === 'number' ? o.size : named ? Number(named[1]) * (named[2] ? 2 : 1) : 512;
		if (!Number.isInteger(size) || size < 8 || size > 2048) wrong('the size of an icon is 8 to 2048.');
		return { path: o.path, size, shape: o.shape === 'mark' ? 'mark' : 'tile', when: str(o, 'when') };
	});
	const commands = list('commands').map((v): TemplateCommand => {
		const o = typeof v === 'string' ? { run: v } : v;
		if (!isObject(o) || typeof o.run !== 'string') return wrong('every command needs a "run".');
		return { run: o.run, windows: str(o, 'windows'), label: str(o, 'label'), when: str(o, 'when'), optional: o.optional === true };
	});
	return {
		name: str(data, 'name')?.trim() || wrong('"name" is missing.'),
		description: str(data, 'description') ?? '',
		category: str(data, 'category')?.trim() || 'My Templates',
		icon: str(data, 'icon'),
		fields,
		values: Object.fromEntries(values),
		only: Object.fromEntries(map('only').map(([glob, when]) => [glob, typeof when === 'string' ? when : wrong(`"only" for "${glob}" has to be a text.`)])),
		plain: texts('plain'),
		icons,
		include: texts('include'),
		commands,
		folder: str(data, 'folder') ?? '{{name}}',
		open: str(data, 'open')
	};
}

/** For a folder without a manifest: it is copied, under another name. */
export const plainManifest = (name: string, category: string): Manifest => ({
	...parseManifest(JSON.stringify({ name, category, description: 'Copied as it is.', fields: [{ id: 'name', label: 'Name', default: name }] })),
	plain: ['**']
});

// ---- values --------------------------------------------------------------------------

export type Values = Record<string, string>;

function words(text: string): string[] {
	return text
		.normalize('NFD')
		.replace(/[\u0300-\u036f']/g, '')
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map((w) => w.toLowerCase());
}
const upperFirst = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
/** A name without any usable letter still has to give a name. */
const some = (text: string) => text || 'project';

export const FILTERS: Record<string, (text: string) => string> = {
	lower: (t) => t.toLowerCase(),
	upper: (t) => t.toUpperCase(),
	kebab: (t) => some(words(t).join('-')),
	snake: (t) => some(words(t).join('_')),
	flat: (t) => some(words(t).join('')),
	pascal: (t) => upperFirst(some(words(t).map(upperFirst).join(''))),
	camel: (t) => {
		const [first = 'project', ...rest] = words(t);
		return first + rest.map(upperFirst).join('');
	},
	/** `com.example` as folders. */
	path: (t) => t.replaceAll('.', '/'),
	/** Between double quotes in JSON, Java, TypeScript, Rust, TOML and YAML. */
	json: (t) => JSON.stringify(t).slice(1, -1),
	xml: (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
};

const PLACE = /\{\{\s*([A-Za-z]\w*)((?:\.[a-z]+)*)\s*\}\}/g;

/** Fills in the places. What names no field stays: other tools use double braces too. */
export function fill(text: string, values: Values): string {
	return text.replace(PLACE, (whole, name: string, filters: string) => {
		if (!Object.hasOwn(values, name)) return whole;
		return filters
			.split('.')
			.slice(1)
			.reduce((t, f) => {
				if (!Object.hasOwn(FILTERS, f)) throw new Error(`"${whole}" uses "${f}", which does not exist. There is ${Object.keys(FILTERS).join(', ')}.`);
				return FILTERS[f]!(t);
			}, values[name]!);
	});
}

/** Below 0 when `a` is the older version. */
export function compareVersions(a: string, b: string): number {
	const parts = (v: string) => (v.match(/\d+/g) ?? []).map(Number);
	const [x, y] = [parts(a), parts(b)];
	for (let i = 0; i < Math.max(x.length, y.length); i++) {
		const d = (x[i] ?? 0) - (y[i] ?? 0);
		if (d) return d;
	}
	return 0;
}

/** Conditions: `kotlin`, `!kotlin`, `build == bun`, `minecraft >= 1.21.4`, with `&&` before `||`. */
export function holds(condition: string | undefined, values: Values): boolean {
	if (condition === undefined) return true;
	const one = (part: string): boolean => {
		const m = /^\s*(!)?\s*([A-Za-z]\w*)\s*(?:(==|!=|>=|<=|>|<)\s*(.*?))?\s*$/.exec(part);
		if (!m || (m[1] && m[3])) throw new Error(`"${condition}" is not a condition.`);
		const [, not, name, op, raw] = m;
		if (!Object.hasOwn(values, name!)) throw new Error(`"${condition}" uses "${name}", which is no field.`);
		const value = values[name!]!;
		if (!op) return (value !== '' && value !== 'false') !== !!not;
		const other = raw!.replace(/^(['"])(.*)\1$/, '$2');
		if (op === '==') return value === other;
		if (op === '!=') return value !== other;
		const d = compareVersions(value, other);
		return op === '>=' ? d >= 0 : op === '<=' ? d <= 0 : op === '>' ? d > 0 : d < 0;
	};
	return condition.split('||').some((any) => any.split('&&').every(one));
}

const TAG = /\{\{\s*(?:#if\s+([^{}]+?)|(else)|(\/if))\s*\}\}/g;

/** Fills in a text, with `{{#if ...}}`, `{{else}}` and `{{/if}}`. A tag alone on its line takes the line along. */
export function render(text: string, values: Values): string {
	const stack: { on: boolean; outer: boolean }[] = [];
	const shown = () => stack.at(-1)?.on ?? true;
	let out = '';
	let at = 0;
	for (const m of text.matchAll(TAG)) {
		if (m[2] && !stack.length) continue;
		let [from, to] = [m.index, m.index + m[0].length];
		const start = text.lastIndexOf('\n', from - 1) + 1;
		const after = /^[ \t]*(\r?\n|$)/.exec(text.slice(to, to + 200));
		if (after && start >= at && !text.slice(start, from).trim()) [from, to] = [start, to + after[0].length];
		if (shown()) out += fill(text.slice(at, from), values);
		at = to;
		if (m[1]) stack.push({ outer: shown(), on: shown() && holds(m[1], values) });
		else if (m[2]) {
			const top = stack.at(-1)!;
			top.on = top.outer && !top.on;
		} else if (!stack.pop()) throw new Error('There is a {{/if}} too many.');
	}
	if (stack.length) throw new Error('A {{#if}} is not closed with {{/if}}.');
	return out + fill(text.slice(at), values);
}

/** What the form starts with, given what was typed: fields follow the ones above them until they are changed. */
export function withDefaults(manifest: Manifest, typed: Values, options: (field: TemplateField) => Option[] = (f) => f.options): Values {
	const values: Values = {};
	for (const field of manifest.fields) {
		let value = Object.hasOwn(typed, field.id) ? typed[field.id]! : fill(field.default, values);
		const list = options(field);
		if (field.type !== 'text' && list.length && !list.some((o) => o.value === value)) value = list[0]!.value;
		values[field.id] = value;
	}
	return values;
}

/** What is wrong with a field, if anything. */
export function problem(field: TemplateField, value: string): string | undefined {
	if (!value.trim()) return field.required ? 'Fill this in.' : undefined;
	if (value.length > 300 || /[\u0000-\u001f\u007f]/.test(value)) return 'This text is too long, or has characters that cannot be used.';
	if (field.pattern && !field.pattern.test(value)) return field.message ?? 'This does not have the right form.';
	return undefined;
}

/** The fields together with the values that are worked out from them. */
export async function resolveValues(manifest: Manifest, form: Values, latest: (source: string, version: string | undefined) => Promise<string | undefined>): Promise<Values> {
	const values = { ...form };
	const work = async (v: Value): Promise<string> => {
		if (typeof v === 'string') return fill(v, values);
		if (Array.isArray(v)) return fill(v.find((c) => holds(c.when, values))?.value ?? '', values);
		return (await latest(v.latest, v.for === undefined ? undefined : fill(v.for, values)).catch(() => undefined)) ?? work(v.otherwise);
	};
	for (const [id, v] of Object.entries(manifest.values)) values[id] = await work(v);
	return values;
}

// ---- files ---------------------------------------------------------------------------

/** `**` for any folders, `*` for a part of a name. A name that ends in a slash is all in that folder. */
export function globMatches(glob: string, path: string): boolean {
	const source = (glob.endsWith('/') ? `${glob}**` : glob).replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (t) => (t === '**/' ? '(?:.*/)?' : t === '**' ? '.*' : t === '*' ? '[^/]*' : t === '?' ? '[^/]' : `\\${t}`));
	return new RegExp(`^${source}$`).test(path);
}

/** Refuses paths that leave the project, that Windows cannot have, or that git would run. */
export function safePath(path: string): string {
	const parts = path.split('/');
	for (const part of parts) {
		const bad = !part || /^\.+$/.test(part) || /[<>:"|?*\\\u0000-\u001f]/.test(part) || /[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part) || /^(\.git|git~\d+)$/i.test(part);
		if (bad) throw new Error(`"${path}" cannot be used as the name of a file.`);
	}
	return path;
}

/** A name for the folder of the project, out of anything. */
export function folderName(text: string): string {
	const name = text
		.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[. ]+$/, '')
		.replace(/^\.+/, '');
	return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `${name}-project` : name;
}

export interface PlannedFile {
	/** In the template. */
	from: string;
	/** In the project. */
	path: string;
	/** Copied without looking inside. */
	plain: boolean;
}

/** Which files the project gets, and under which names. */
export function planFiles(manifest: Manifest, paths: readonly string[], values: Values): PlannedFile[] {
	const rules = Object.entries(manifest.only);
	const seen = new Map<string, string>();
	const out: PlannedFile[] = [];
	for (const from of paths) {
		if (from === MANIFEST || !rules.every(([glob, when]) => !globMatches(glob, from) || holds(when, values))) continue;
		const plain = manifest.plain.some((g) => globMatches(g, from));
		const path = safePath(plain ? from : fill(from, values));
		const other = seen.get(path.toLowerCase());
		if (other) throw new Error(`"${other}" and "${from}" would both become "${path}".`);
		seen.set(path.toLowerCase(), from);
		out.push({ from, path, plain });
	}
	return out;
}

/** The commands that apply, as they will run. */
export function commandsFor(manifest: Manifest, values: Values, windows: boolean): { run: string; label?: string; optional?: boolean }[] {
	return manifest.commands
		.filter((c) => holds(c.when, values))
		.map((c) => {
			const run = fill((windows && c.windows) || c.run, values);
			if (/[\u0000-\u001f\u007f]/.test(run)) throw new Error('A command has characters that cannot be shown.');
			return { run, label: c.label && fill(c.label, values), optional: c.optional };
		});
}

/** One text with all files of a template: `=== path` before each. */
export function readBundle(text: string): Map<string, string> {
	const files = new Map<string, string>();
	for (const part of text.replace(/\r\n/g, '\n').split(/^=== /m).slice(1)) {
		const end = part.indexOf('\n');
		files.set(part.slice(0, end).trim(), part.slice(end + 1).replace(/\n+$/, '\n'));
	}
	return files;
}

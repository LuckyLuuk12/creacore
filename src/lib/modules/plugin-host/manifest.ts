/** What a plugin says about itself (creacore.json), checked before anything of it is used. */

export const API_VERSION = 1;

export interface PluginSetting {
	key: string;
	title: string;
	description: string;
	type: 'string' | 'number' | 'boolean' | 'enum';
	default: string | number | boolean;
	options?: { value: string; label: string }[];
}

export interface PluginManifest {
	id: string;
	name: string;
	version: string;
	description: string;
	author?: string;
	main: string;
	/** Runs when CreaCore starts instead of on first use. */
	startup: boolean;
	permissions: string[];
	commands: { id: string; title: string; menu?: 'editor' | 'explorer' }[];
	panels: { id: string; title: string; location: 'left' | 'right' | 'bottom' }[];
	viewers: { id: string; title: string; extensions: string[] }[];
	status: { id: string; title: string; side: 'left' | 'right'; command?: string }[];
	settings: PluginSetting[];
}

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/** What a permission lets a plugin do, for the question at installing. Undefined for one that does not exist. */
export function describePermission(permission: string): string | undefined {
	if (permission === 'editor') return 'Read and change the text in the active editor';
	if (permission === 'files.read') return 'Read all files in the open folder, except hidden ones';
	if (permission === 'files.write') return 'Create and change files in the open folder, except hidden ones';
	if (permission === 'clipboard') return 'Put text on the clipboard';
	const host = permission.startsWith('network:') && permission.slice(8);
	return host && HOST.test(host) ? `Send and receive data over the internet with ${host}` : undefined;
}

/** Those that `next` has and `granted` does not. */
export const morePermissions = (next: readonly string[], granted: readonly string[]) => next.filter((p) => !granted.includes(p));

export function parseManifest(text: string): PluginManifest {
	let raw: Record<string, unknown>;
	try {
		raw = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
	} catch (error) {
		throw new Error(`creacore.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('creacore.json has to be an object.');
	const wrong = (what: string): never => {
		throw new Error(`creacore.json: ${what}`);
	};
	const str = (from: Record<string, unknown>, key: string, most: number, needed = true): string => {
		const value = from[key];
		if (value === undefined && !needed) return '';
		if (typeof value !== 'string' || (needed && !value.trim()) || value.length > most) return wrong(`"${key}" has to be a text of at most ${most} characters.`);
		// Control and direction characters could make a question show something else than it says.
		return value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').trim();
	};
	const list = (key: string): Record<string, unknown>[] => {
		const value = raw[key] ?? [];
		if (!Array.isArray(value) || value.length > 50 || value.some((v) => !v || typeof v !== 'object')) return wrong(`"${key}" has to be a list of at most 50 objects.`);
		return value as Record<string, unknown>[];
	};
	const ids = (key: string, items: { id: string }[]) => {
		if (new Set(items.map((i) => i.id)).size !== items.length) wrong(`"${key}" uses an id twice.`);
	};
	const id = (from: Record<string, unknown>, key = 'id') => {
		const value = str(from, key, 60);
		return /^[a-z][a-z0-9-]*$/i.test(value) ? value : wrong(`"${value}" is not a valid ${key}: use letters, digits and dashes.`);
	};

	const own = id(raw);
	if (own !== own.toLowerCase()) wrong('"id" has to be lowercase.');
	if (raw.api !== API_VERSION) wrong(typeof raw.api === 'number' && raw.api > API_VERSION ? 'this plugin needs a newer version of CreaCore.' : `"api" has to be ${API_VERSION}.`);
	const main = str(raw, 'main', 200);
	if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)*\.js$/.test(main)) wrong('"main" has to be a .js file in the plugin\'s folder.');
	const permissions = raw.permissions ?? [];
	if (!Array.isArray(permissions) || permissions.length > 30) return wrong('"permissions" has to be a list.');
	for (const p of permissions) if (typeof p !== 'string' || !describePermission(p)) wrong(`there is no permission "${String(p)}".`);

	const commands = list('commands').map((c) => ({ id: id(c), title: str(c, 'title', 80), menu: c.menu === 'editor' || c.menu === 'explorer' ? c.menu : undefined }) as const);
	const panels = list('panels').map((p) => ({ id: id(p), title: str(p, 'title', 40), location: p.location === 'right' || p.location === 'bottom' ? p.location : 'left' }) as const);
	const viewers = list('viewers').map((v) => {
		const extensions = v.extensions;
		if (!Array.isArray(extensions) || !extensions.length || extensions.length > 50 || extensions.some((e) => typeof e !== 'string' || !/^[a-z0-9_-]{1,20}$/.test(e))) return wrong('"extensions" of a viewer has to list extensions in lowercase, without dot.');
		return { id: id(v), title: str(v, 'title', 60), extensions: extensions as string[] };
	});
	const status = list('status').map((s) => {
		const command = s.command === undefined ? undefined : id(s, 'command');
		if (command && !commands.some((c) => c.id === command)) wrong(`the status item names the command "${command}", which is not listed.`);
		return { id: id(s), title: str(s, 'title', 60), side: s.side === 'left' ? 'left' : 'right', command } as const;
	});
	const settings = list('settings').map((s): PluginSetting => {
		const type = s.type;
		if (type !== 'string' && type !== 'number' && type !== 'boolean' && type !== 'enum') return wrong('the type of a setting has to be string, number, boolean or enum.');
		if (typeof s.default !== (type === 'enum' ? 'string' : type)) wrong('the default of a setting has to be of its type.');
		const options = type === 'enum' && Array.isArray(s.options) ? s.options.slice(0, 50).map((o: Record<string, unknown>) => ({ value: str(o, 'value', 80), label: str(o, 'label', 80) })) : undefined;
		if (type === 'enum' && !options?.some((o) => o.value === s.default)) wrong('a setting with choices needs "options" that hold its default.');
		return { key: id(s, 'key'), title: str(s, 'title', 80), description: str(s, 'description', 300, false), type, default: s.default as string, options };
	});
	ids('commands', commands);
	ids('panels', panels);
	ids('viewers', viewers);
	ids('status', status);
	ids(
		'settings',
		settings.map((s) => ({ id: s.key }))
	);
	return {
		id: own,
		name: str(raw, 'name', 60),
		version: str(raw, 'version', 30),
		description: str(raw, 'description', 300, false),
		author: str(raw, 'author', 80, false) || undefined,
		main,
		startup: raw.startup === true || status.length > 0,
		permissions: [...new Set(permissions as string[])].sort(),
		commands,
		panels,
		viewers,
		status,
		settings
	};
}

import type { Application } from '#lib/app/application.svelte.ts';
import { listFiles, readBytes, statPath, writeBytes } from '#lib/app/native-project.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { basename, dirname, join, relative, samePath } from '#lib/core/paths/paths.ts';
import { activeCodeView } from '#lib/modules/text-files/code/views.ts';
import type { PluginManifest } from './manifest';

const MOST_BYTES = 50 * 1024 * 1024;

/** A path in the open folder as a plugin gives it: relative, with slashes, and nothing hidden. */
export function safeParts(path: unknown): string[] {
	if (typeof path !== 'string' || !path || path.length > 1000) throw new Error('A path is needed.');
	const parts = path.replace(/\\/g, '/').split('/');
	for (const part of parts) {
		if (!part || part === '..' || part === '.') throw new Error(`"${path}" is not a path inside the open folder.`);
		// Hidden files hold keys and what other programs run (.git, .env, .vscode). `~1` is a short name for one on Windows.
		if (part.startsWith('.') || /~\d/.test(part)) throw new Error(`"${path}" is hidden, so plugins cannot use it.`);
		if (/[<>:"|?*\u0000-\u001f]|[. ]$/.test(part)) throw new Error(`"${path}" is not a valid path.`);
	}
	return parts;
}

/** The address when the plugin may use it. */
export function allowedUrl(url: unknown, permissions: readonly string[]): URL {
	const parsed = URL.canParse(String(url)) ? new URL(String(url)) : undefined;
	if (parsed?.protocol !== 'https:') throw new Error('Only https addresses can be used.');
	if (parsed.port || parsed.username || parsed.password || !permissions.includes(`network:${parsed.hostname}`)) throw new Error(`This plugin has no permission for ${parsed.host}.`);
	return parsed;
}

const text = (value: unknown, most: number) => String(value ?? '').slice(0, most);
const need = (manifest: PluginManifest, permission: string) => {
	if (!manifest.permissions.includes(permission)) throw new Error(`This plugin has no permission "${permission}". It has to be in creacore.json.`);
};

/** A path of the open folder that does not leave it through a link. */
async function insideFolder(app: Application, path: unknown): Promise<string> {
	const root = app.project.root;
	if (!root) throw new Error('No folder is open.');
	let at = root;
	for (const part of safeParts(path)) {
		at = join(at, part);
		if ((await statPath(at).catch(() => null))?.isSymlink) throw new Error(`"${String(path)}" is a link, which plugins cannot follow.`);
	}
	return at;
}

async function request(manifest: PluginManifest, address: unknown, options: { method?: unknown; headers?: unknown; body?: unknown }) {
	if (!isTauri()) throw new Error('Plugins can only use the internet in the desktop app.');
	const { invoke } = await import('#lib/core/platform/backend.ts');
	let url = allowedUrl(address, manifest.permissions);
	let method = text(options?.method ?? 'GET', 10).toUpperCase();
	if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method)) throw new Error(`"${method}" cannot be used.`);
	const headers = Object.entries((options?.headers ?? {}) as object).map(([k, v]) => [k, String(v)] as [string, string]);
	// The server is chosen by the address, which is checked, and not by a header.
	if (headers.some(([k]) => /^(host|:.*|proxy-.*|forwarded|x-forwarded-.*)$/i.test(k.trim()))) throw new Error('This header cannot be set.');
	let body = options?.body instanceof Uint8Array ? options.body : undefined;
	if (body && body.length > MOST_BYTES) throw new Error('This is too much to send.');
	for (let hop = 0; hop < 6; hop++) {
		const answer = await invoke<{ status: number; headers: [string, string][]; body: string; cut: boolean }>('http_send', { request: { method, url: url.href, headers, body: body && toBase64(body), noRedirect: true } });
		const next = [301, 302, 303, 307, 308].includes(answer.status) && answer.headers.find(([k]) => k.toLowerCase() === 'location')?.[1];
		if (!next) {
			if (answer.cut) throw new Error('The answer is too large.');
			return { status: answer.status, headers: Object.fromEntries(answer.headers.map(([k, v]) => [k.toLowerCase(), v])), bytes: Uint8Array.from(atob(answer.body), (c) => c.charCodeAt(0)) };
		}
		// Each step is checked, so a server cannot send the plugin's request elsewhere.
		url = allowedUrl(new URL(next, url), manifest.permissions);
		if (answer.status < 307 && method !== 'HEAD') {
			method = 'GET';
			body = undefined;
		}
	}
	throw new Error('The address keeps redirecting.');
}

function toBase64(bytes: Uint8Array): string {
	let out = '';
	for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(out);
}

export interface PluginData {
	get(key: string): unknown;
	set(key: string, value: unknown): void;
}

/** Answers everything a plugin can ask for. This is the border: nothing from a plugin is trusted here. */
export class PluginApi {
	#notices: number[] = [];

	constructor(
		private readonly app: Application,
		private readonly manifest: PluginManifest,
		private readonly data: PluginData,
		private readonly ui: { render(panel: string, tree: unknown): void; status(id: string, value: string): void; viewed(view: string): Promise<Uint8Array>; listen(what: string): void }
	) {}

	async handle(method: string, args: unknown[]): Promise<unknown> {
		const { app, manifest, ui } = this;
		const log = app.logs.scoped(`plugin ${manifest.id}`);
		switch (method) {
			case 'log': {
				const level = args[0] === 'error' ? 'error' : args[0] === 'warn' ? 'warn' : 'info';
				return log[level](text(args[1], 4000));
			}
			case 'notify': {
				const now = Date.now();
				this.#notices = this.#notices.filter((t) => now - t < 30_000);
				if (this.#notices.length >= 5) throw new Error('Too many notifications.');
				this.#notices.push(now);
				const severity = args[1] === 'error' || args[1] === 'warning' || args[1] === 'success' ? args[1] : 'info';
				app.notifications.notify({ severity, title: text(args[0], 300), source: manifest.name });
				return;
			}
			case 'pick': {
				if (!Array.isArray(args[0])) throw new Error('A list of items is needed.');
				const items = args[0].slice(0, 5000).map((item: unknown, i) => {
					const o = item && typeof item === 'object' ? (item as { label?: unknown; description?: unknown }) : { label: item };
					return { id: String(i), label: text(o.label, 300), description: text((o as { description?: unknown }).description, 300) };
				});
				const picked = await app.quickInput.show({ placeholder: `${manifest.name}: ${text(args[1] ?? 'choose', 200)}`, items, matchOnDescription: true });
				return picked && Number(picked.id);
			}
			case 'ask': {
				return app.dialogs.prompt({ title: `${manifest.name} asks`, message: text(args[0], 300), value: text(args[1], 2000) });
			}
			case 'setStatus': {
				if (!manifest.status.some((s) => s.id === args[0])) throw new Error(`There is no status item "${text(args[0], 60)}" in creacore.json.`);
				return ui.status(String(args[0]), text(args[1], 60).replace(/\s+/g, ' '));
			}
			case 'render': {
				if (!manifest.panels.some((p) => p.id === args[0])) throw new Error(`There is no panel "${text(args[0], 60)}" in creacore.json.`);
				return ui.render(String(args[0]), args[1]);
			}
			case 'viewed':
				return ui.viewed(text(args[0], 100));
			case 'listen':
				if (args[0] === 'editor') need(manifest, 'editor');
				return ui.listen(text(args[0], 20));
			case 'editor.get':
				need(manifest, 'editor');
				return this.editor();
			case 'editor.replace': {
				need(manifest, 'editor');
				const view = this.#view();
				if (!view) throw new Error('No text editor is active.');
				if (view.state.readOnly) throw new Error('This file cannot be changed.');
				const length = view.state.doc.length;
				const [from, to] = [Number(args[0]), Number(args[1])];
				if (!(from >= 0 && from <= to && to <= length)) throw new Error('This range is not in the text.');
				view.dispatch({ changes: { from, to, insert: text(args[2], 20_000_000) }, userEvent: 'input.plugin' });
				return;
			}
			case 'files.list': {
				need(manifest, 'files.read');
				const root = app.project.root;
				if (!root) throw new Error('No folder is open.');
				const { files } = await listFiles(root);
				return files.map((f) => f.replace(/\\/g, '/')).filter((f) => !f.split('/').some((p) => p.startsWith('.')));
			}
			case 'files.read': {
				need(manifest, 'files.read');
				const path = await insideFolder(app, args[0]);
				if (((await statPath(path))?.size ?? 0) > MOST_BYTES) throw new Error('This file is too large for a plugin.');
				return new Uint8Array(await readBytes(path));
			}
			case 'files.write': {
				need(manifest, 'files.write');
				const path = await insideFolder(app, args[0]);
				if (!(args[1] instanceof Uint8Array) || args[1].length > MOST_BYTES) throw new Error('There is nothing to write, or too much.');
				if (app.documents.all().some((d) => d.dirty && d.resource && samePath(d.resource, path))) throw new Error('This file is open with changes that are not saved.');
				const before = await statPath(path).catch(() => null);
				if (before?.isDir) throw new Error('This is a folder.');
				if (before) await app.files.beforeWrite(path, 'replace');
				await writeBytes(path, args[1]);
				app.project.notifyChanged([dirname(path)]);
				return;
			}
			case 'net.fetch':
				return request(manifest, args[0], (args[1] ?? {}) as object);
			case 'clipboard.write':
				need(manifest, 'clipboard');
				return navigator.clipboard.writeText(text(args[0], 10_000_000));
			case 'storage.get':
				return this.data.get(text(args[0], 200));
			case 'storage.set': {
				// Plain data only, and no more than settings are for.
				const value: unknown = args[1] === undefined ? undefined : JSON.parse(JSON.stringify(args[1]) ?? 'null');
				return this.data.set(text(args[0], 200), value);
			}
			case 'settings.get': {
				if (!manifest.settings.some((s) => s.key === args[0])) throw new Error(`There is no setting "${text(args[0], 60)}" in creacore.json.`);
				return (app.settings as unknown as { get(key: string): unknown }).get(settingKey(manifest, String(args[0])));
			}
			default:
				throw new Error(`There is no "${text(method, 60)}".`);
		}
	}

	/** The active text editor, unless it shows a hidden file: those can hold keys and are off limits everywhere. */
	#view() {
		const path = this.app.editorArea.activeDocument?.resource;
		const inside = path && ((this.app.project.root && relative(this.app.project.root, path)) || basename(path));
		return inside && inside.split(/[\\/]/).some((part) => part.startsWith('.')) ? undefined : activeCodeView(this.app);
	}

	editor(): { name: string; text: string; from: number; to: number } | undefined {
		const view = this.#view();
		if (!view) return undefined;
		const { from, to } = view.state.selection.main;
		return { name: this.app.editorArea.activeDocument?.title ?? '', text: view.state.doc.toString(), from, to };
	}
}

export const settingKey = (manifest: PluginManifest, key: string) => `plugin.${manifest.id}.${key}`;

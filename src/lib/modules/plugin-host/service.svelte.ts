import Blocks from '@lucide/svelte/icons/blocks';
import { SvelteMap } from 'svelte/reactivity';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { readBytes, statPath } from '#lib/app/native-project.ts';
import type { AnySettingDefinition } from '#lib/core/settings/settings-service.ts';
import { basename, join, relative, samePath } from '#lib/core/paths/paths.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import type { StateStorage } from '#lib/core/persistence/state-storage.ts';
import { unzip } from '#lib/modules/vscode/unzip.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { PluginApi, settingKey } from './api';
import { describePermission, morePermissions, parseManifest, type PluginManifest } from './manifest';
import { Sandbox } from './sandbox';
import { readTree, type Node } from './tree';

const MOST_CODE = 3 * 1024 * 1024;
const MOST_DATA = 1024 * 1024;

export interface StoredPlugin {
	manifest: PluginManifest;
	code: string;
	/** What the user agreed to; never more than this is allowed. */
	granted: string[];
	/** Set for a plugin in development: where Reload reads it again. */
	folder?: string;
	data: Record<string, unknown>;
}

export const moduleId = (id: string) => `plugin.${id}`;
const storageKey = (id: string) => `plugin-${id}`;

/** A plugin's files, from its zip or its folder. */
export async function readPackage(path: string): Promise<{ manifest: PluginManifest; code: string; folder?: string }> {
	const entry = await statPath(path);
	if (!entry) throw new Error(`"${basename(path)}" does not exist.`);
	let read: (name: string) => Promise<Uint8Array | undefined>;
	if (entry.isDir) {
		read = async (name) => {
			const file = join(path, ...name.split('/'));
			const stat = await statPath(file).catch(() => null);
			if (stat && stat.size > MOST_CODE) throw new Error(`"${name}" is too large.`);
			return stat ? new Uint8Array(await readBytes(file)) : undefined;
		};
	} else {
		if (entry.size > MOST_CODE) throw new Error('This file is too large to be a plugin.');
		const files = await unzip(new Uint8Array(await readBytes(path)), 10 * MOST_CODE).catch(() => {
			throw new Error('This is not a plugin: a plugin is a .ccplugin file (a zip) or a folder with creacore.json in it.');
		});
		// A zip of the folder itself has everything one level down.
		const top = files.has('creacore.json') ? '' : [...files.keys()].find((n) => /^[^/]+\/creacore\.json$/.test(n))?.replace('creacore.json', '');
		read = async (name) => (top === undefined ? undefined : files.get(top + name));
	}
	const head = await read('creacore.json');
	if (!head) throw new Error('There is no creacore.json in it.');
	const manifest = parseManifest(new TextDecoder().decode(head));
	const code = await read(manifest.main);
	if (!code) throw new Error(`"${manifest.main}" is missing.`);
	if (code.length > MOST_CODE) throw new Error(`"${manifest.main}" is too large.`);
	return { manifest, code: new TextDecoder().decode(code), folder: entry.isDir ? path : undefined };
}

/** A running plugin and what it shows. */
export class PluginRuntime {
	panels = new SvelteMap<string, { tree?: Node; error?: string }>();
	status = new SvelteMap<string, string>();
	#sandbox: Sandbox;
	#views = new Map<string, string>();
	#stops: (() => void)[] = [];
	#next = 0;

	constructor(
		private readonly app: Application,
		readonly plugin: StoredPlugin,
		save: () => void
	) {
		const { manifest } = plugin;
		const api = new PluginApi(
			app,
			{ ...manifest, permissions: manifest.permissions.filter((p) => plugin.granted.includes(p)) },
			{
				get: (key) => (Object.hasOwn(plugin.data, key) ? plugin.data[key] : undefined),
				set: (key, value) => {
					const next = { ...plugin.data, [key]: value };
					if (JSON.stringify(next).length > MOST_DATA) throw new Error('A plugin can keep at most 1 MB.');
					plugin.data = next;
					save();
				}
			},
			{
				render: (panel, tree) => void this.panels.set(panel, { tree: readTree(tree) }),
				status: (id, value) => void this.status.set(id, value),
				viewed: async (view) => {
					const path = this.#views.get(view);
					if (!path) throw new Error('This file is not shown any more.');
					return new Uint8Array(await readBytes(path));
				},
				listen: (what) => this.#listen(what, api)
			}
		);
		this.#sandbox = new Sandbox(plugin.code, manifest.id, (method, args) => api.handle(method, args), (message) => app.logs.scoped(`plugin ${manifest.id}`).error(message));
	}

	get ready(): Promise<void> {
		return this.#sandbox.ready;
	}

	#listen(what: string, api: PluginApi): void {
		const tell = (event: string, value?: () => unknown) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			this.#stops.push(() => clearTimeout(timer));
			return () => {
				clearTimeout(timer);
				timer = setTimeout(() => void this.#sandbox.call(event, value?.()).catch(() => {}), 250);
			};
		};
		if (what === 'settings') {
			const mine = settingKey(this.plugin.manifest, '');
			const changed = tell('event:settings');
			const sub = this.app.settings.onDidChange(({ keys }) => (keys as readonly string[]).some((k) => k.startsWith(mine)) && changed());
			this.#stops.push(() => sub.dispose());
		} else if (what === 'editor') {
			const changed = tell('event:editor', () => api.editor());
			const subs = [this.app.events.on('editor:activeChanged', changed), this.app.documents.onDidChangeContent(changed)];
			this.#stops.push(() => subs.forEach((s) => s.dispose()));
			changed();
		}
	}

	command(id: string, path?: string): Promise<unknown> {
		return this.#sandbox.call(`command:${id}`, path === undefined ? undefined : { path });
	}

	/** Something in a drawn tree was used. */
	async use(call: string, value?: unknown): Promise<void> {
		if (!call.startsWith('ui:')) return;
		await this.#sandbox.call(call, value).catch((error) => this.app.reportError(error, `"${this.plugin.manifest.name}" failed`));
	}

	/** Draws a file; `close` when it is not shown any more. */
	async view(viewer: string, path: string): Promise<{ tree: Node; close: () => void }> {
		const view = `${viewer}-${++this.#next}`;
		this.#views.set(view, path);
		try {
			return { tree: readTree(await this.#sandbox.call(`viewer:${viewer}`, view, { name: basename(path) })), close: () => this.#views.delete(view) };
		} catch (error) {
			this.#views.delete(view);
			throw error;
		}
	}

	stop(): void {
		this.#stops.forEach((s) => s());
		this.#sandbox.close();
	}
}

/** Installed plugins: kept in the app's own storage, each a module of its own that can be turned on and off. */
export class PluginService {
	plugins = $state.raw<StoredPlugin[]>([]);
	running = new SvelteMap<string, PluginRuntime>();
	#index: PersistedDocument<{ ids: string[] }>;
	#documents = new Map<string, PersistedDocument<{ plugin?: StoredPlugin }>>();

	constructor(private readonly storage: StateStorage) {
		this.#index = new PersistedDocument(storage, { key: 'plugins', version: 1, defaults: () => ({ ids: [] }) });
	}

	#document(id: string): PersistedDocument<{ plugin?: StoredPlugin }> {
		let document = this.#documents.get(id);
		if (!document) this.#documents.set(id, (document = new PersistedDocument(this.storage, { key: storageKey(id), version: 1, defaults: () => ({}) })));
		return document;
	}

	/** Reads what is installed. One that cannot be read is left out. */
	async load(): Promise<ModuleDefinition[]> {
		await this.#index.load();
		const found: StoredPlugin[] = [];
		for (const id of this.#index.value.ids ?? []) {
			const document = this.#document(id);
			await document.load().catch(() => undefined);
			const { plugin } = document.value;
			try {
				// Checked again: storage is a file on disk that other programs can write.
				if (plugin && parseManifest(JSON.stringify({ ...plugin.manifest, api: 1 })).id === id && typeof plugin.code === 'string') found.push({ ...plugin, granted: plugin.granted ?? [], data: plugin.data ?? {} });
			} catch {
				// Not usable any more.
			}
		}
		this.plugins = found;
		return found.map((p) => this.#module(p));
	}

	/** Installs or updates a plugin after asking. Returns undefined when the user said no. */
	async install(app: Application, path: string, develop = false): Promise<StoredPlugin | undefined> {
		const { manifest, code, folder } = await readPackage(path);
		const before = this.plugins.find((p) => p.manifest.id === manifest.id);
		const more = morePermissions(manifest.permissions, before?.granted ?? []);
		// Reloading one's own plugin asks only when it wants more, or lies somewhere else than before.
		const known = develop && before?.folder && folder && samePath(before.folder, folder);
		if (!known || more.length) {
			const list = (permissions: string[]) => permissions.map((p) => `•  ${describePermission(p)}`).join('\n');
			const message = [
				`Version ${manifest.version}${manifest.author ? `, by ${manifest.author} (not checked)` : ''}${before ? `. Replaces version ${before.manifest.version}.` : ''}`,
				manifest.description,
				manifest.permissions.length ? `It will be able to:\n${list(manifest.permissions)}` : 'It asks for no access to your files, your text or the internet.',
				manifest.permissions.some((p) => p.startsWith('network:')) && manifest.permissions.some((p) => p === 'editor' || p === 'files.read') ? 'Because it can also use the internet, it could send what it reads to these addresses.' : '',
				before && more.length ? `New in this version:\n${list(more)}` : '',
				'Only install plugins from people you trust.'
			];
			const choice = await app.dialogs.confirm({
				title: `${before ? 'Update' : 'Install'} "${manifest.name}"?`,
				message: message.filter(Boolean).join('\n\n'),
				buttons: [
					{ id: 'yes', label: before ? 'Update' : 'Install', kind: 'primary' },
					{ id: 'no', label: 'Cancel', kind: 'secondary' }
				],
				cancelId: 'no'
			});
			if (choice !== 'yes') return undefined;
		}
		const plugin: StoredPlugin = { manifest, code, granted: manifest.permissions, folder: develop ? folder : undefined, data: before?.data ?? {} };
		const shown = manifest.panels.map((p) => `${moduleId(manifest.id)}.${p.id}`).filter((id) => app.context.get(`panelShown.${id}`) === true);
		if (before) await app.modules.remove(moduleId(manifest.id));
		this.plugins = [...this.plugins.filter((p) => p !== before), plugin];
		this.#save(plugin);
		app.modules.install(this.#module(plugin));
		// Panels that were open are open again after an update.
		for (const id of shown) if (app.context.get(`panelShown.${id}`) !== true) await app.run(`workbench.panel.${id}.toggle`);
		if (manifest.startup || shown.length) await app.modules.activate(moduleId(manifest.id));
		return plugin;
	}

	async uninstall(app: Application, id: string): Promise<void> {
		await app.modules.remove(moduleId(id));
		this.plugins = this.plugins.filter((p) => p.manifest.id !== id);
		this.#index.update((d) => {
			d.ids = d.ids.filter((i) => i !== id);
		});
		this.#documents.delete(id);
		await this.storage.delete(storageKey(id));
	}

	#save(plugin: StoredPlugin): void {
		// One that was replaced or removed in the meantime writes nothing any more.
		if (!this.plugins.includes(plugin)) return;
		const { id } = plugin.manifest;
		this.#document(id).update((d) => {
			d.plugin = { ...plugin };
		});
		if (!this.#index.value.ids.includes(id)) this.#index.update((d) => void d.ids.push(id));
	}

	/** A plugin as a module: what it declares is there at once, its code starts on first use. */
	#module(plugin: StoredPlugin): ModuleDefinition {
		const { manifest } = plugin;
		const own = moduleId(manifest.id);
		const { running } = this;
		return {
			id: own,
			name: manifest.name,
			category: 'Installed',
			description: manifest.description || undefined,
			activation: manifest.startup ? 'startup' : 'lazy',
			dependencies: ['plugin-host', 'text-files'],

			register: ({ app, subscriptions: subs }) => {
				const runtime = async () => {
					await app.modules.activate(own);
					return running.get(manifest.id)!;
				};
				if (manifest.settings.length) {
					const definitions = manifest.settings.map(({ key, ...s }) => ({ ...s, key: settingKey(manifest, key), category: manifest.name, owner: own }));
					// Their keys are only known now, so they are not in the typed list.
					subs.add(app.settings.register(definitions as unknown as AnySettingDefinition[]));
				}
				for (const c of manifest.commands) {
					const id = `${own}.${c.id}`;
					subs.add(
						app.commands.register({
							id,
							title: c.title,
							category: manifest.name,
							icon: Blocks,
							owner: own,
							handler: async (arg?: unknown) => {
								const path = c.menu === 'explorer' ? (Array.isArray(arg) ? arg[0] : arg) : undefined;
								const inside = typeof path === 'string' && app.project.root ? relative(app.project.root, path)?.replace(/\\/g, '/') : undefined;
								await (await runtime()).command(c.id, inside);
							}
						})
					);
					if (c.menu) subs.add(app.menus.registerItems([{ menu: c.menu === 'editor' ? 'editor/context' : 'explorer/context', command: id, title: c.title, group: '8_plugins', order: 1, when: c.menu === 'explorer' ? 'explorerIsFile && !explorerMulti && !explorerInArchive' : undefined }]));
				}
				for (const p of manifest.panels) subs.add(app.panels.register({ id: `${own}.${p.id}`, title: p.title, icon: Blocks, defaultLocation: p.location, owner: own, component: () => import('./PluginPanel.svelte') }));
				for (const v of manifest.viewers) {
					const typeId = `${own}.${v.id}`;
					const document = (path: string): DocumentInit => ({ typeId, title: basename(path), resource: path, singletonKey: `${typeId}:${path}` });
					subs.add(
						app.editors.register({
							typeId,
							label: v.title,
							icon: Blocks,
							owner: own,
							component: () => import('./PluginViewer.svelte'),
							// Never instead of an editor of CreaCore: chosen with Open With, or when nothing else opens the file.
							files: { extensions: v.extensions, priority: 'option', open: async (path) => document(path) },
							session: {
								save: (d) => ({ path: d.resource }),
								restore: (state) => {
									const path = (state as { path?: unknown })?.path;
									return typeof path === 'string' ? document(path) : undefined;
								}
							}
						})
					);
				}
				for (const s of manifest.status)
					subs.add(
						app.statusBar.register({
							id: `${own}.${s.id}`,
							name: `${manifest.name}: ${s.title}`,
							alignment: s.side,
							priority: 1,
							text: () => running.get(manifest.id)?.status.get(s.id) ?? '',
							tooltip: () => `${manifest.name}: ${s.title}`,
							command: s.command && `${own}.${s.command}`
						})
					);
			},

			activate: async ({ app, subscriptions: subs }) => {
				const runtime = new PluginRuntime(app, plugin, () => this.#save(plugin));
				running.set(manifest.id, runtime);
				subs.add({
					dispose: () => {
						runtime.stop();
						running.delete(manifest.id);
					}
				});
				try {
					await runtime.ready;
				} catch (error) {
					runtime.stop();
					running.delete(manifest.id);
					throw error;
				}
			}
		};
	}
}

export const pluginState = $state<{ service?: PluginService }>({});

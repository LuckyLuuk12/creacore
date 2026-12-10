import type { Application } from '#lib/app/application.svelte.ts';
import { openExternalUrl } from '#lib/app/native.ts';
import { createPath, deletePaths, listDir, nativeErrorMessage, readBytes, readText, statPath, writeText } from '#lib/app/native-project.ts';
import { DisposableStore, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { languageOf } from '#lib/modules/text-files/code/languages.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import { compatibility, keybinding, localize, parseJsonc } from '../manifest';
import * as registry from '../registry';
import type { ExtensionManifest, InstalledExtension } from '../registry';
import { resolveTheme, schemeOf, themeTokens, type VsTheme } from '../themes';
import { activeCodeView } from '#lib/modules/text-files/code/views.ts';
import type { EditorSnapshot, FromWorker, HostState, TextChange, ToWorker } from './protocol';

export type RunState = 'inactive' | 'loading' | 'active' | 'failed';

export interface ExtensionStatus {
	state: RunState;
	error?: string;
	/** Parts of the API the extension used that CreaCore does not have yet. */
	unsupported: string[];
	/** What CreaCore took from its manifest (themes, commands, ...). */
	contributed: string[];
}

const MAX_EDITOR_TEXT = 2 * 1024 * 1024;

/**
 * Installed VS Code extensions in this window: their declarative parts
 * (themes, commands, shortcuts, settings) become CreaCore contributions,
 * and their web builds run in the extension host worker, activated on the
 * events they declare. A failing extension is marked failed; the app and
 * the other extensions carry on.
 */
export class ExtensionService {
	installed = $state<InstalledExtension[]>([]);
	status = $state<Record<string, ExtensionStatus>>({});
	loaded = $state(false);

	#worker: Worker | undefined;
	#nextRequest = 1;
	#pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
	#contributions = new Map<string, DisposableStore>();
	#loadedInHost = new Set<string>();
	#statusItems = new Map<string, Disposable>();
	#disposables = new DisposableStore();
	#mementos: PersistedDocument<{ values: Record<string, string> }>;

	constructor(private readonly app: Application) {
		this.#mementos = new PersistedDocument(app.storage, {
			key: 'vscode-extension-state',
			version: 1,
			defaults: () => ({ values: {} }),
			validate: (raw) => {
				const values = (raw as { values?: unknown })?.values;
				return { values: values && typeof values === 'object' ? (values as Record<string, string>) : {} };
			}
		});
		this.#disposables.add(app.events.on('editor:activeChanged', () => this.#sendState({ editor: this.#editor() })));
		this.#disposables.add(app.events.on('project:changed', () => this.#sendState({ workspaceFolder: app.project.root })));
		this.#disposables.add(
			app.settings.onDidChange((e) => {
				if (e.keys.includes('vscode.settings')) this.#sendState({ settings: this.#settings() });
				if (e.keys.includes('vscode.disabledExtensions')) void (this.disabled.some((d) => this.#loadedInHost.has(d)) ? this.restart() : this.refresh());
			})
		);
	}

	get disabled(): string[] {
		const value = this.app.settings.get('vscode.disabledExtensions');
		return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
	}

	isEnabled(id: string): boolean {
		return !this.disabled.includes(id);
	}

	setEnabled(id: string, enabled: boolean): void {
		const next = enabled ? this.disabled.filter((d) => d !== id) : [...new Set([...this.disabled, id])];
		this.app.settings.set('vscode.disabledExtensions', next);
	}

	statusOf(id: string): ExtensionStatus {
		return this.status[id] ?? { state: 'inactive', unsupported: [], contributed: [] };
	}

	#setStatus(id: string, change: Partial<ExtensionStatus>) {
		this.status = { ...this.status, [id]: { ...this.statusOf(id), ...change } };
	}

	async start(): Promise<void> {
		await this.#mementos.load().catch(() => undefined);
		await this.refresh();
		for (const ext of this.installed) {
			const events = ext.manifest.activationEvents ?? [];
			if (this.isEnabled(ext.id) && ext.manifest.browser && events.some((e) => e === '*' || e === 'onStartupFinished' || e.startsWith('workspaceContains:'))) {
				void this.activate(ext.id).catch(() => undefined);
			}
		}
		this.#disposables.add(
			this.app.events.on('editor:activeChanged', () => {
				const languageId = this.#editor()?.languageId;
				if (!languageId) return;
				for (const ext of this.installed) {
					if (this.isEnabled(ext.id) && ext.manifest.browser && ext.manifest.activationEvents?.includes(`onLanguage:${languageId}`)) void this.activate(ext.id).catch(() => undefined);
				}
			})
		);
	}

	/** Reads the installed extensions again and updates what they contribute. */
	async refresh(): Promise<void> {
		const list = await registry.list().catch((error) => {
			this.app.log.warn(`Could not list VS Code extensions: ${nativeErrorMessage(error)}`);
			return [] as InstalledExtension[];
		});
		const localized = await Promise.all(list.map((ext) => this.#localize(ext)));
		this.installed = localized;
		const wanted = new Set(localized.filter((e) => this.isEnabled(e.id)).map((e) => e.id));
		for (const [id, store] of this.#contributions) {
			if (!wanted.has(id)) {
				store.dispose();
				this.#contributions.delete(id);
				this.#setStatus(id, { contributed: [] });
			}
		}
		for (const ext of localized) if (wanted.has(ext.id) && !this.#contributions.has(ext.id)) await this.#contribute(ext);
		this.loaded = true;
	}

	async #localize(ext: InstalledExtension): Promise<InstalledExtension> {
		const nls = await registry
			.readText(ext.id, 'package.nls.json')
			.then((t) => parseJsonc(t) as Record<string, unknown>)
			.catch(() => undefined);
		return { ...ext, manifest: localize(ext.manifest, nls) };
	}

	// ---- contributions --------------------------------------------------------------

	async #contribute(ext: InstalledExtension): Promise<void> {
		const store = new DisposableStore();
		this.#contributions.set(ext.id, store);
		const contributed: string[] = [];
		const contributes = (ext.manifest.contributes ?? {}) as Record<string, unknown>;
		const label = ext.manifest.displayName ?? ext.manifest.name;

		const themes = Array.isArray(contributes.themes) ? (contributes.themes as { id?: string; label?: string; uiTheme?: string; path?: string }[]) : [];
		for (const theme of themes) {
			if (!theme.path) continue;
			try {
				const load = (from: string) => async (path: string): Promise<VsTheme> => parseJsonc(await registry.readText(ext.id, registry.normalize(`${from.split('/').slice(0, -1).join('/')}/${path}`))) as VsTheme;
				const file = registry.normalize(theme.path);
				const raw = (await load('')(file)) as VsTheme;
				const resolved = await resolveTheme(raw, async (p) => load(file)(p));
				const themeId = `vscode:${ext.id}:${theme.id ?? theme.label ?? file}`;
				store.add(this.app.theme.register({ id: themeId, label: `${theme.label ?? theme.id ?? label}`, kind: schemeOf(theme.uiTheme, resolved.type), tokens: themeTokens(resolved) }));
				contributed.push(`Theme: ${theme.label ?? theme.id}`);
			} catch (error) {
				this.app.log.warn(`${ext.id}: theme ${theme.label ?? theme.path} could not be read: ${nativeErrorMessage(error)}`);
			}
		}

		const keys = new Map<string, string>();
		for (const k of Array.isArray(contributes.keybindings) ? (contributes.keybindings as { command?: string; key?: string; win?: string; mac?: string; linux?: string }[]) : []) {
			const key = keybinding(k.win ?? k.key);
			if (k.command && key && !keys.has(k.command)) keys.set(k.command, key);
		}
		const commands = Array.isArray(contributes.commands) ? (contributes.commands as { command?: string; title?: string; category?: string }[]) : [];
		for (const c of commands) {
			if (!c.command || this.app.commands.get(c.command)) continue;
			try {
				store.add(
					this.app.commands.register({
						id: c.command,
						title: typeof c.title === 'string' ? c.title : c.command,
						category: c.category ?? label,
						keybinding: keys.get(c.command),
						owner: 'vscode',
						handler: (...args: unknown[]) => this.runCommand(ext.id, c.command!, args)
					})
				);
			} catch (error) {
				this.app.log.warn(`${ext.id}: command ${c.command}: ${nativeErrorMessage(error)}`);
			}
		}
		if (commands.length) contributed.push(`${commands.length} command${commands.length === 1 ? '' : 's'}`);
		if (contributes.configuration) contributed.push('Settings');
		this.#setStatus(ext.id, { contributed });
	}

	/** Default values of every setting the enabled extensions declare. */
	#defaults(manifest: ExtensionManifest): Record<string, unknown> {
		const config = manifest.contributes?.configuration;
		const sections = (Array.isArray(config) ? config : config ? [config] : []) as { properties?: Record<string, { default?: unknown }> }[];
		const out: Record<string, unknown> = {};
		for (const section of sections) for (const [key, p] of Object.entries(section.properties ?? {})) if (p && 'default' in p) out[key] = p.default;
		return out;
	}

	#settings(): Record<string, unknown> {
		const value = this.app.settings.get('vscode.settings');
		return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
	}

	// ---- running code --------------------------------------------------------------

	async runCommand(id: string, command: string, args: unknown[]): Promise<unknown> {
		const ext = this.installed.find((e) => e.id === id);
		if (!ext) return;
		if (!ext.manifest.browser) {
			this.app.notifications.warn(
				`"${ext.manifest.displayName ?? ext.manifest.name}" cannot run here`,
				'This command needs Node.js, which CreaCore does not run for extensions yet. Its web version is missing.'
			);
			return;
		}
		try {
			await this.activate(id);
			this.#sendState({ editor: this.#editor() });
			return await this.#request({ type: 'command', command, args: JSON.parse(JSON.stringify(args ?? [])) as unknown[], requestId: 0 });
		} catch (error) {
			this.app.notifications.error(`${ext.manifest.displayName ?? ext.manifest.name}: ${command} failed`, nativeErrorMessage(error));
		}
	}

	#activations = new Map<string, Promise<void>>();

	activate(id: string): Promise<void> {
		let activation = this.#activations.get(id);
		if (!activation) {
			activation = this.#activate(id);
			this.#activations.set(id, activation);
			activation.catch(() => this.#activations.delete(id));
		}
		return activation;
	}

	async #activate(id: string): Promise<void> {
		const ext = this.installed.find((e) => e.id === id);
		if (!ext?.manifest.browser) throw new Error(`${id} has no web version`);
		this.#setStatus(id, { state: 'loading', error: undefined });
		try {
			if (!this.#loadedInHost.has(id)) {
				const main = registry.normalize(ext.manifest.browser.replace(/^\.\//, ''));
				const entry = [main, `${main}.js`].find(Boolean)!;
				const files = await this.#collectFiles(id, entry.endsWith('.js') ? entry : `${entry}.js`);
				const mementos = Object.fromEntries(Object.entries(this.#mementos.value.values).filter(([k]) => k.startsWith(`${id}:`)));
				this.#post({ type: 'load', id, extensionPath: ext.path, main: Object.keys(files)[0]!, files, manifest: JSON.parse(JSON.stringify(ext.manifest)), defaults: this.#defaults(ext.manifest), mementos });
				this.#loadedInHost.add(id);
			}
			await this.#request({ type: 'activate', id, requestId: 0 });
			this.#setStatus(id, { state: 'active' });
		} catch (error) {
			const message = nativeErrorMessage(error);
			this.#setStatus(id, { state: 'failed', error: message });
			this.app.log.error(`VS Code extension ${id} failed to start: ${message}`);
			throw error;
		}
	}

	/** The entry file and every file it requires by a relative path, read ahead (requires are synchronous). */
	async #collectFiles(id: string, entry: string): Promise<Record<string, string>> {
		const files: Record<string, string> = {};
		const queue = [entry];
		let total = 0;
		while (queue.length) {
			const file = queue.shift()!;
			if (file in files) continue;
			let text: string | undefined;
			for (const candidate of [file, `${file}.js`, `${file}/index.js`, `${file}.json`]) {
				text = await registry.readText(id, candidate).catch(() => undefined);
				if (text !== undefined) {
					files[candidate] = text;
					total += text.length;
					break;
				}
			}
			if (text === undefined || total > 40 * 1024 * 1024) continue;
			const dir = file.split('/').slice(0, -1).join('/');
			for (const m of text.matchAll(/require\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)) queue.push(registry.normalize(`${dir}/${m[1]}`));
		}
		if (!Object.keys(files).length) throw new Error(`its entry file ${entry} is missing`);
		return files;
	}

	#ensureWorker(): Worker {
		if (this.#worker) return this.#worker;
		const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'vscode-extension-host' });
		worker.onmessage = (event: MessageEvent<FromWorker>) => void this.#onMessage(event.data);
		worker.onerror = (event) => {
			this.app.log.error(`VS Code extension host: ${event.message}`);
			event.preventDefault();
		};
		this.#worker = worker;
		worker.postMessage({ type: 'init', state: { workspaceFolder: this.app.project.root, settings: this.#settings(), editor: this.#editor() } satisfies HostState } satisfies ToWorker);
		return worker;
	}

	#post(message: ToWorker) {
		this.#ensureWorker().postMessage(message);
	}

	#sendState(state: Partial<HostState>) {
		this.#worker?.postMessage({ type: 'state', state } satisfies ToWorker);
	}

	#request(message: Extract<ToWorker, { requestId: number }>): Promise<unknown> {
		const requestId = this.#nextRequest++;
		return new Promise((resolve, reject) => {
			this.#pending.set(requestId, { resolve, reject });
			this.#post({ ...message, requestId } as ToWorker);
		});
	}

	#editor(): EditorSnapshot | undefined {
		const document = this.app.editorArea.activeDocument;
		if (!document?.resource || !(document.model instanceof TextFileModel)) return undefined;
		const text = document.model.text;
		const view = activeCodeView(this.app);
		const position = (offset: number): [number, number] => {
			const line = view!.state.doc.lineAt(offset);
			return [line.number - 1, offset - line.from];
		};
		return {
			path: document.resource,
			languageId: languageOf(document.resource)?.id ?? 'plaintext',
			text: text.length > MAX_EDITOR_TEXT ? text.slice(0, MAX_EDITOR_TEXT) : text,
			dirty: document.dirty,
			selections: view?.state.selection.ranges.map((r) => [...position(r.anchor), ...position(r.head)] as [number, number, number, number])
		};
	}

	async #onMessage(message: FromWorker): Promise<void> {
		switch (message.type) {
			case 'result': {
				const waiting = this.#pending.get(message.requestId);
				this.#pending.delete(message.requestId);
				if (message.error) waiting?.reject(new Error(message.error));
				else waiting?.resolve(message.value);
				return;
			}
			case 'unsupported': {
				const status = this.statusOf(message.id);
				if (!status.unsupported.includes(message.api)) this.#setStatus(message.id, { unsupported: [...status.unsupported, message.api] });
				this.app.log.info(`VS Code extension ${message.id} used ${message.api}, which CreaCore does not support yet`);
				return;
			}
			case 'log':
				this.app.logs.scoped(`ext:${message.id}`)[message.level](message.message);
				return;
			case 'call':
				try {
					const value = await this.#handle(message.method, message.args);
					this.#worker?.postMessage({ type: 'result', requestId: message.requestId, value } satisfies ToWorker);
				} catch (error) {
					this.#worker?.postMessage({ type: 'result', requestId: message.requestId, error: nativeErrorMessage(error) } satisfies ToWorker);
				}
		}
	}

	/** What the `vscode` API asks of the app. */
	async #handle(method: string, args: unknown[]): Promise<unknown> {
		const app = this.app;
		const str = (i: number) => String(args[i] ?? '');
		switch (method) {
			case 'message': {
				const [level, text, items] = args as ['info' | 'warning' | 'error', string, string[]];
				if (items.length) {
					const picked = await app.quickInput.show({ placeholder: text, items: items.map((label, i) => ({ id: String(i), label })) });
					return picked ? Number(picked.id) : undefined;
				}
				if (level === 'error') app.notifications.error(text);
				else if (level === 'warning') app.notifications.warn(text);
				else app.notifications.info(text);
				return undefined;
			}
			case 'quickPick': {
				const [items, placeholder] = args as [{ label: string; description?: string }[], string | undefined];
				const picked = await app.quickInput.show({ placeholder, items: items.map((item, i) => ({ id: String(i), label: item.label, description: item.description })), matchOnDescription: true });
				return picked ? Number(picked.id) : undefined;
			}
			case 'inputBox': {
				const o = (args[0] ?? {}) as { prompt?: string; value?: string; placeHolder?: string; password?: boolean; title?: string };
				return app.dialogs.prompt({ title: o.title ?? o.prompt ?? 'Input', message: o.title ? o.prompt : undefined, placeholder: o.placeHolder, value: o.value, password: o.password });
			}
			case 'output':
				app.logs.scoped(`ext:${str(0)}`).info(str(1));
				return undefined;
			case 'showOutput':
				return app.run('workbench.showOutput').catch(() => undefined);
			case 'statusBar': {
				const item = args[0] as { id: string; visible: boolean; text: string; tooltip?: string; command?: string; left: boolean; priority: number };
				this.#statusItems.get(item.id)?.dispose();
				this.#statusItems.delete(item.id);
				if (item.visible) {
					// "$(icon)" codicons have no CreaCore icon; their names are dropped.
					const text = item.text.replace(/\$\([^)]+\)\s*/g, '').trim();
					this.#statusItems.set(item.id, app.statusBar.register({ id: `vscode.${item.id}`, alignment: item.left ? 'left' : 'right', priority: item.priority, text: () => text, tooltip: item.tooltip ? () => item.tooltip! : undefined, command: item.command }));
				}
				return undefined;
			}
			case 'executeCommand': {
				const [command, commandArgs] = args as [string, unknown[]];
				const mapped = BUILTIN_COMMANDS[command] ?? command;
				if (!app.commands.get(mapped)) throw new Error(`The command "${command}" does not exist in CreaCore`);
				return app.run(mapped, ...(commandArgs ?? []));
			}
			case 'updateSetting': {
				const next = { ...this.#settings() };
				if (args[1] === undefined) delete next[str(0)];
				else next[str(0)] = args[1];
				app.settings.set('vscode.settings', next);
				return undefined;
			}
			case 'openFile':
				return app.run('file.openPath', str(0));
			case 'readDocument': {
				const path = str(0);
				const open = app.documents.all().find((d) => d.resource === path && d.model instanceof TextFileModel);
				const text = open ? (open.model as TextFileModel).text : await readText(path);
				return { path, languageId: languageOf(path)?.id ?? 'plaintext', text, dirty: !!open?.dirty } satisfies EditorSnapshot;
			}
			case 'applyEdits': {
				const [path, changes, text] = args as [string, TextChange[], string];
				const document = app.documents.all().find((d) => d.resource === path && d.model instanceof TextFileModel);
				const model = document?.model as TextFileModel | undefined;
				if (!document || !model || model.readOnly) return false;
				// Through the open editor, the change is one undo step and the cursor follows it.
				const view = app.editorArea.activeDocument === document ? activeCodeView(app) : undefined;
				if (view) {
					const length = view.state.doc.length;
					if (changes.some((c) => c.from < 0 || c.to > length || c.from > c.to)) return false;
					view.dispatch({ changes, userEvent: 'input.extension' });
				} else {
					// The editor keeps the file's own line breaks when saving.
					model.text = text;
					document.dirty = true;
				}
				return true;
			}
			case 'saveActive': {
				const document = app.editorArea.activeDocument;
				if (!document) return false;
				await app.documents.save(document.id);
				return true;
			}
			case 'fs.readFile':
				return Array.from(new Uint8Array(await readBytes(str(0))));
			case 'fs.writeFile':
				// Text only for now: bytes are written as UTF-8.
				await writeText(str(0), new TextDecoder().decode(new Uint8Array(args[1] as number[])));
				return undefined;
			case 'fs.stat': {
				const entry = await statPath(str(0));
				if (!entry) throw new Error(`EntryNotFound: ${str(0)}`);
				return { type: entry.isDir ? 2 : 1, size: entry.size, mtime: entry.modified ?? 0, ctime: entry.modified ?? 0 };
			}
			case 'fs.readDirectory':
				return (await listDir(str(0))).map((e) => [e.name, e.isDir ? 2 : 1]);
			case 'fs.createDirectory':
				return createPath(str(0), true);
			case 'fs.delete':
				return deletePaths([str(0)], false);
			case 'clipboard.read':
				return navigator.clipboard.readText().catch(() => '');
			case 'clipboard.write':
				return navigator.clipboard.writeText(str(0)).catch(() => undefined);
			case 'openExternal': {
				const url = str(0);
				if (/^(https?|mailto):/i.test(url)) await openExternalUrl(url);
				else throw new Error('Only web and mail links can be opened');
				return undefined;
			}
			case 'memento':
				this.#mementos.update((d) => {
					d.values[str(0)] = str(1);
				});
				return undefined;
			default:
				throw new Error(`CreaCore does not support "${method}" yet`);
		}
	}

	// ---- install, update, remove ----------------------------------------------------

	async install(namespace: string, name: string): Promise<InstalledExtension> {
		const installed = await registry.install(namespace, name);
		await this.#restartIfLoaded(installed.id);
		await this.refresh();
		const compat = compatibility(installed.manifest);
		this.app.notifications.success(`Installed ${installed.manifest.displayName ?? installed.manifest.name}`, compat.summary);
		return installed;
	}

	async installFile(path: string): Promise<InstalledExtension> {
		const installed = await registry.installFile(path);
		await this.#restartIfLoaded(installed.id);
		await this.refresh();
		return installed;
	}

	async uninstall(id: string): Promise<void> {
		await this.#restartIfLoaded(id);
		this.#contributions.get(id)?.dispose();
		this.#contributions.delete(id);
		await registry.uninstall(id);
		const { [id]: _removed, ...rest } = this.status;
		this.status = rest;
		await this.refresh();
	}

	/** Restarts the extension host and reads the installed extensions again. */
	async restart(): Promise<void> {
		const active = Object.entries(this.status)
			.filter(([, s]) => s.state === 'active')
			.map(([id]) => id);
		this.#stopWorker();
		for (const store of this.#contributions.values()) store.dispose();
		this.#contributions.clear();
		await this.refresh();
		for (const id of active) if (this.isEnabled(id)) void this.activate(id).catch(() => undefined);
	}

	/** Code cannot be unloaded from a worker: the host restarts without it. */
	async #restartIfLoaded(id: string): Promise<void> {
		if (!this.#loadedInHost.has(id)) return;
		this.#contributions.get(id)?.dispose();
		this.#contributions.delete(id);
		const others = [...this.#loadedInHost].filter((x) => x !== id && this.statusOf(x).state === 'active');
		this.#stopWorker();
		for (const other of others) void this.activate(other).catch(() => undefined);
	}

	#stopWorker() {
		this.#worker?.terminate();
		this.#worker = undefined;
		this.#loadedInHost.clear();
		this.#activations.clear();
		for (const waiting of this.#pending.values()) waiting.reject(new Error('The extension host restarted'));
		this.#pending.clear();
		for (const item of this.#statusItems.values()) item.dispose();
		this.#statusItems.clear();
		for (const [id, s] of Object.entries(this.status)) if (s.state !== 'inactive') this.#setStatus(id, { state: 'inactive' });
	}

	dispose(): void {
		this.#stopWorker();
		for (const store of this.#contributions.values()) store.dispose();
		this.#contributions.clear();
		this.#disposables.dispose();
		void this.#mementos.flush();
	}
}

/** VS Code command ids extensions call, as CreaCore commands. */
const BUILTIN_COMMANDS: Record<string, string> = {
	'workbench.action.quickOpen': 'workbench.quickOpen',
	'workbench.action.showCommands': 'workbench.showCommands',
	'workbench.action.files.save': 'editor.save',
	'workbench.action.files.openFile': 'file.open',
	'workbench.action.files.newUntitledFile': 'file.newTextFile',
	'workbench.action.openSettings': 'preferences.openSettings',
	'vscode.open': 'file.openPath'
};

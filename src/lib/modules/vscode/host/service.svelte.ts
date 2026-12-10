import DOMPurify from 'dompurify';
import { indentUnit } from '@codemirror/language';
import type { Application } from '#lib/app/application.svelte.ts';
import { openExternalUrl, pickOpenPath, pickSavePath } from '#lib/app/native.ts';
import { createPath, deletePaths, listDir, listFiles, nativeErrorMessage, pickFolder, readBytes, readText, renamePath, statPath, writeText } from '#lib/app/native-project.ts';
import { DisposableStore, toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import { samePath } from '#lib/core/paths/paths.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { renderMarkdown } from '#lib/modules/markdown/render.ts';
import { applyCodeEdits, openLocation, showLocations } from '#lib/modules/text-files/code/commands.ts';
import { decorations, diagnostics, onEditorActivity, registerLanguageFeatures, type CodeCompletion, type CodeLocation, type LanguageFeatureProvider } from '#lib/modules/text-files/code/intelligence.svelte.ts';
import { reveal } from '#lib/modules/text-files/code/navigation.ts';
import { codeView } from '#lib/modules/text-files/code/views.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { matchGlob } from '../glob';
import { contributedLanguages, languageIdOf } from '../languages';
import { compatibility, keybinding, localize, parseJsonc } from '../manifest';
import * as registry from '../registry';
import type { ExtensionManifest, InstalledExtension } from '../registry';
import { resolveTheme, schemeOf, themeTokens, type VsTheme } from '../themes';
import { startNodeHost, startWebHost, type HostConnection, type HostKind } from './connection';
import { nodeAvailable, pickNode, resolveNode } from './node.svelte';
import { textChange } from './text-change';
import type { CompletionData, DocumentData, EditData, EditorData, Feature, FromHost, HostState, HoverData, LocationData, RangeData, SignatureData, SymbolData, ToHost } from './protocol';

export type RunState = 'inactive' | 'loading' | 'active' | 'failed';

export interface ExtensionStatus {
	state: RunState;
	error?: string;
	/** Where its code runs. */
	runtime?: HostKind;
	/** Parts of the API the extension used that CreaCore does not have yet. */
	unsupported: string[];
	/** What CreaCore took from its manifest (themes, commands, ...). */
	contributed: string[];
}

/** Larger files are not given to extensions. */
const MAX_DOCUMENT_TEXT = 8 * 1024 * 1024;
const REQUEST_TIMEOUT = 15_000;

interface SyncedDocument {
	text: string;
	version: number;
}

interface Host {
	connection: HostConnection;
	pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
	loaded: Set<string>;
	documents: Map<string, SyncedDocument>;
	triggers: string[];
	provider: Disposable;
	/** The path last sent as the active editor. */
	editor?: string;
}

const keyOf = (path: string) => {
	const p = path.replace(/\\/g, '/');
	return /^[a-z]:/i.test(p) ? p.toLowerCase() : p;
};

/**
 * Installed VS Code extensions in this window: their declarative parts
 * (themes, commands, shortcuts, settings) become CreaCore contributions,
 * and their code runs in an extension host, activated on the events they
 * declare: Node.js builds in a Node.js process, web builds in a worker.
 * Language features they register (definitions, references, hover,
 * completion, problems) reach the code editor. A failing extension is
 * marked failed; the app and the other extensions carry on.
 */
export class ExtensionService {
	installed = $state<InstalledExtension[]>([]);
	status = $state<Record<string, ExtensionStatus>>({});
	loaded = $state(false);
	/** The Node.js extensions run with, once known. */
	node = $state<{ path: string; version: string } | undefined>(undefined);

	#hosts: Partial<Record<HostKind, Host>> = {};
	#starting: Partial<Record<HostKind, Promise<Host>>> = {};
	#nextRequest = 1;
	#contributions = new Map<string, DisposableStore>();
	#statusItems = new Map<string, Disposable>();
	#progress = new Map<string, Disposable>();
	#disposables = new DisposableStore();
	#mementos: PersistedDocument<{ values: Record<string, string> }>;
	#activations = new Map<string, Promise<void>>();
	/** Asked for a Node.js this session already (not again on every activation). */
	#askedForNode = false;
	#nodeLookup: Promise<{ path: string; version: string } | undefined> | undefined;
	#dirtyDocuments = new Set<string>();
	#syncTimer: ReturnType<typeof setTimeout> | undefined;
	#fileList: { root: string; files: Promise<string[]> } | undefined;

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
		const d = this.#disposables;
		d.add(app.events.on('editor:activeChanged', () => this.#onActiveEditor()));
		d.add(onEditorActivity(({ path }) => this.#sendEditor(path)));
		d.add(app.events.on('document:opened', ({ documentId }) => this.#whenLoaded(documentId)));
		d.add(app.events.on('document:saved', ({ documentId }) => this.#onSaved(documentId)));
		d.add(app.events.on('document:closed', () => this.#onClosed()));
		d.add(app.documents.onDidChangeContent((document) => this.#onContent(document)));
		d.add(app.events.on('theme:changed', ({ scheme }) => this.#broadcast({ type: 'state', state: { colorScheme: scheme } })));
		d.add(
			app.events.on('project:changed', ({ root }) => {
				this.#fileList = undefined;
				this.#broadcast({ type: 'state', state: { workspaceFolder: root } });
				void this.#activateForWorkspace();
			})
		);
		d.add(
			app.project.onDidChangeFiles((folders) => {
				this.#fileList = undefined;
				for (const folder of folders) this.#broadcast({ type: 'fileEvent', kind: 'change', path: folder });
			})
		);
		d.add(
			app.settings.onDidChange((e) => {
				if (e.keys.includes('vscode.settings')) this.#broadcast({ type: 'state', state: { settings: this.#settings() } });
				if (e.keys.includes('vscode.disabledExtensions')) void (this.disabled.some((id) => this.#hostOf(id)) ? this.restart() : this.refresh());
				if (e.keys.includes('vscode.nodePath')) {
					this.#nodeLookup = undefined;
					this.node = undefined;
					if (this.#hosts.node) void this.#restartHost('node');
				}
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

	/** Whether this extension's code can run here (Node.js builds need the desktop app). */
	runnable(manifest: ExtensionManifest): boolean {
		return !!manifest.browser || (!!manifest.main && nodeAvailable());
	}

	async start(): Promise<void> {
		await this.#mementos.load().catch(() => undefined);
		await this.refresh();
		for (const ext of this.#enabled()) {
			const events = ext.manifest.activationEvents ?? [];
			if (events.some((e) => e === '*' || e === 'onStartupFinished')) void this.activate(ext.id).catch(() => undefined);
		}
		void this.#activateForWorkspace();
		this.#onActiveEditor();
	}

	#enabled(): InstalledExtension[] {
		return this.installed.filter((e) => this.isEnabled(e.id) && this.runnable(e.manifest));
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
		if (Array.isArray(contributes.languages) && contributes.languages.length) contributed.push('Languages');
		if (Array.isArray(contributes.snippets) && contributes.snippets.length) contributed.push('Snippets');
		this.#setStatus(ext.id, { contributed });
	}

	/** Default values of every setting an extension declares. */
	#defaults(manifest: ExtensionManifest): Record<string, unknown> {
		const config = manifest.contributes?.configuration;
		const sections = (Array.isArray(config) ? config : config ? [config] : []) as { properties?: Record<string, { default?: unknown }> }[];
		const out: Record<string, unknown> = {};
		for (const section of sections) for (const [key, p] of Object.entries(section.properties ?? {})) if (p && 'default' in p) out[key] = p.default;
		return $state.snapshot(out) as Record<string, unknown>;
	}

	#settings(): Record<string, unknown> {
		const value = this.app.settings.get('vscode.settings');
		return value && typeof value === 'object' && !Array.isArray(value) ? ($state.snapshot(value) as Record<string, unknown>) : {};
	}

	#languageId(path: string): string {
		return languageIdOf(path, contributedLanguages(this.#enabled().map((e) => e.manifest)));
	}

	// ---- activation -----------------------------------------------------------------

	/** Extensions waiting for a language: their `onLanguage` events and the languages they add. */
	#activateForLanguage(languageId: string) {
		for (const ext of this.#enabled()) {
			if (this.#activations.has(ext.id)) continue;
			const events = ext.manifest.activationEvents ?? [];
			const languages = ((ext.manifest.contributes as { languages?: { id?: string }[] } | undefined)?.languages ?? []).map((l) => l?.id);
			if (events.includes(`onLanguage:${languageId}`) || events.includes('onLanguage') || languages.includes(languageId)) void this.activate(ext.id).catch(() => undefined);
		}
	}

	/** `workspaceContains:` events, against the open folder's files. */
	async #activateForWorkspace() {
		const root = this.app.project.root;
		if (!root) return;
		const waiting = this.#enabled().filter((ext) => !this.#activations.has(ext.id) && (ext.manifest.activationEvents ?? []).some((e) => e.startsWith('workspaceContains:')));
		if (!waiting.length) return;
		const files = await this.#files(root);
		for (const ext of waiting) {
			const patterns = (ext.manifest.activationEvents ?? []).filter((e) => e.startsWith('workspaceContains:')).map((e) => e.slice('workspaceContains:'.length));
			if (patterns.some((p) => files.some((f) => matchGlob(p, f)))) void this.activate(ext.id).catch(() => undefined);
		}
	}

	/** Root-relative paths of the open folder's files (cached until files change). */
	#files(root: string): Promise<string[]> {
		if (this.#fileList?.root !== root) {
			const files = listFiles(root, {}, 50_000)
				.then((r) => r.files)
				.catch(() => [] as string[]);
			this.#fileList = { root, files };
		}
		return this.#fileList.files;
	}

	async runCommand(id: string, command: string, args: unknown[]): Promise<unknown> {
		const ext = this.installed.find((e) => e.id === id);
		if (!ext) return;
		const name = ext.manifest.displayName ?? ext.manifest.name;
		if (!this.runnable(ext.manifest)) {
			this.app.notifications.warn(`"${name}" cannot run here`, 'Its code needs Node.js, which extensions only get in the desktop app.');
			return;
		}
		try {
			await this.activate(id);
			const host = this.#hostOf(id);
			if (!host) throw new Error('It is not running');
			this.#flushDocuments();
			this.#sendEditor(this.app.editorArea.activeDocument?.resource);
			return await this.#request(host, { type: 'command', command, args: JSON.parse(JSON.stringify(args ?? [])) as unknown[], requestId: 0 }, 0);
		} catch (error) {
			this.app.notifications.error(`${name}: ${command} failed`, nativeErrorMessage(error));
		}
	}

	activate(id: string): Promise<void> {
		let activation = this.#activations.get(id);
		if (!activation) {
			activation = this.#activate(id);
			this.#activations.set(id, activation);
			activation.catch(() => this.#activations.delete(id));
		}
		return activation;
	}

	/** The Node.js to use; asks the user once per session when none is found. */
	async #node(reason: string): Promise<{ path: string; version: string } | undefined> {
		this.#nodeLookup ??= resolveNode(this.app);
		let node = await this.#nodeLookup;
		if (!node && !this.#askedForNode) {
			this.#askedForNode = true;
			const path = await pickNode(this.app, reason);
			if (path) {
				this.#nodeLookup = resolveNode(this.app);
				node = await this.#nodeLookup;
			}
		}
		this.node = node;
		return node;
	}

	async #activate(id: string): Promise<void> {
		const ext = this.installed.find((e) => e.id === id);
		if (!ext) throw new Error(`${id} is not installed`);
		const name = ext.manifest.displayName ?? ext.manifest.name;
		this.#setStatus(id, { state: 'loading', error: undefined });
		try {
			let kind: HostKind | undefined = ext.manifest.main && nodeAvailable() ? 'node' : ext.manifest.browser ? 'web' : undefined;
			if (kind === 'node' && !(await this.#node(`"${name}" needs Node.js.`))) kind = ext.manifest.browser ? 'web' : undefined;
			if (!kind) throw new Error(ext.manifest.main ? 'It needs Node.js: choose one with "Extensions: Choose Node.js"' : 'It has no code that CreaCore can run');
			const host = await this.#host(kind);
			if (!host.loaded.has(id)) {
				const manifest = $state.snapshot(ext.manifest) as ExtensionManifest;
				const mementos = Object.fromEntries(Object.entries(this.#mementos.value.values).filter(([k]) => k.startsWith(`${id}:`)));
				const base = { type: 'load' as const, id, extensionPath: ext.path, manifest, defaults: this.#defaults(ext.manifest), mementos };
				if (kind === 'node') host.connection.post({ ...base, main: ext.manifest.main!.replace(/^\.\//, '') });
				else {
					const main = registry.normalize(ext.manifest.browser!.replace(/^\.\//, ''));
					const files = await this.#collectFiles(id, main.endsWith('.js') ? main : `${main}.js`);
					host.connection.post({ ...base, main: Object.keys(files)[0]!, files });
				}
				host.loaded.add(id);
			}
			this.#setStatus(id, { runtime: kind });
			await this.#request(host, { type: 'activate', id, requestId: 0 }, 0);
			this.#setStatus(id, { state: 'active' });
			// What it missed while starting: the editor that is open now.
			this.#onActiveEditor();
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

	// ---- hosts ------------------------------------------------------------------------

	#hostOf(id: string): Host | undefined {
		return Object.values(this.#hosts).find((h) => h?.loaded.has(id));
	}

	#host(kind: HostKind): Promise<Host> {
		const running = this.#hosts[kind];
		if (running) return Promise.resolve(running);
		this.#starting[kind] ??= this.#startHost(kind).finally(() => delete this.#starting[kind]);
		return this.#starting[kind]!;
	}

	async #startHost(kind: HostKind): Promise<Host> {
		let host: Host | undefined;
		const callbacks = {
			message: (message: FromHost) => host && void this.#onMessage(host, message),
			log: (line: string, error: boolean) => this.app.logs.scoped(`ext:${kind}-host`)[error ? 'warn' : 'info'](line),
			exit: (reason: string) => {
				if (!host || this.#hosts[kind] !== host) return;
				this.app.log.error(`The ${kind === 'node' ? 'Node.js' : 'web'} extension host stopped: ${reason}`);
				const affected = [...host.loaded];
				this.#dropHost(kind);
				for (const id of affected) this.#setStatus(id, { state: 'failed', error: `The extension host stopped (${reason}). Use "Reload Extensions" to start it again.` });
			}
		};
		let connection: HostConnection;
		if (kind === 'node') {
			const node = await this.#node('Extensions need Node.js.');
			if (!node) throw new Error('No Node.js was chosen');
			connection = await startNodeHost(node.path, this.app.project.root, callbacks);
		} else connection = startWebHost(callbacks);
		host = { connection, pending: new Map(), loaded: new Set(), documents: new Map(), triggers: [], provider: toDisposable(() => undefined) };
		host.provider = registerLanguageFeatures(this.#provider(host));
		this.#hosts[kind] = host;
		const state: HostState = { workspaceFolder: this.app.project.root, settings: this.#settings(), colorScheme: this.app.theme.current.kind, storageRoot: connection.storageRoot };
		connection.post({ type: 'init', state });
		for (const document of this.app.documents.all()) this.#syncDocument(host, document);
		this.#sendEditor(this.app.editorArea.activeDocument?.resource);
		return host;
	}

	#dropHost(kind: HostKind) {
		const host = this.#hosts[kind];
		if (!host) return;
		delete this.#hosts[kind];
		host.connection.stop();
		host.provider.dispose();
		for (const waiting of host.pending.values()) waiting.reject(new Error('The extension host stopped'));
		host.pending.clear();
		for (const id of host.loaded) {
			this.#activations.delete(id);
			diagnostics.clearOwners(`${kind}:${id}:`);
			decorations.clearPrefix(`${id}.`);
			for (const [key, item] of this.#statusItems) {
				if (!key.startsWith(`${id}.`)) continue;
				item.dispose();
				this.#statusItems.delete(key);
			}
			if (this.statusOf(id).state !== 'failed') this.#setStatus(id, { state: 'inactive' });
		}
	}

	async #restartHost(kind: HostKind) {
		const host = this.#hosts[kind];
		if (!host) return;
		const active = [...host.loaded].filter((id) => this.statusOf(id).state === 'active' && this.isEnabled(id));
		this.#dropHost(kind);
		for (const id of active) void this.activate(id).catch(() => undefined);
	}

	#broadcast(message: ToHost) {
		for (const host of Object.values(this.#hosts)) host?.connection.post(message);
	}

	#request(host: Host, message: Extract<ToHost, { requestId: number }>, timeout = REQUEST_TIMEOUT): Promise<unknown> {
		const requestId = this.#nextRequest++;
		return new Promise((resolve, reject) => {
			const timer = timeout ? setTimeout(() => host.pending.get(requestId)?.reject(new Error('The extension did not answer in time')), timeout) : undefined;
			host.pending.set(requestId, {
				resolve: (v) => {
					clearTimeout(timer);
					host.pending.delete(requestId);
					resolve(v);
				},
				reject: (e) => {
					clearTimeout(timer);
					host.pending.delete(requestId);
					reject(e);
				}
			});
			host.connection.post({ ...message, requestId } as ToHost);
		});
	}

	// ---- documents and editors, mirrored into the hosts -----------------------------------

	#textDocument(document: EditorDocument | undefined): { path: string; model: TextFileModel } | undefined {
		if (!document?.resource || !(document.model instanceof TextFileModel) || !document.model.loaded) return undefined;
		if (document.model.text.length > MAX_DOCUMENT_TEXT) return undefined;
		return { path: document.resource, model: document.model };
	}

	#documentOf(path: string): EditorDocument | undefined {
		return this.app.documents.all().find((d) => d.resource && samePath(d.resource, path));
	}

	/** Sends an open document to a host that does not have it yet. */
	#syncDocument(host: Host, document: EditorDocument): boolean {
		const text = this.#textDocument(document);
		if (!text) return false;
		const key = keyOf(text.path);
		if (host.documents.has(key)) return true;
		const lf = text.model.text.replace(/\r\n/g, '\n');
		host.documents.set(key, { text: lf, version: 1 });
		const data: DocumentData = { path: text.path, languageId: this.#languageId(text.path), version: 1, text: lf, dirty: document.dirty, eol: text.model.text.includes('\r\n') ? 'crlf' : 'lf' };
		host.connection.post({ type: 'docOpen', doc: data });
		return true;
	}

	/** A newly opened file is sent once it has loaded. */
	#whenLoaded(documentId: string, tries = 0) {
		const document = this.app.documents.get(documentId);
		if (!document) return;
		if (!this.#textDocument(document)) {
			if (tries < 50 && document.model instanceof TextFileModel) setTimeout(() => this.#whenLoaded(documentId, tries + 1), 100);
			return;
		}
		for (const host of Object.values(this.#hosts)) if (host) this.#syncDocument(host, document);
		this.#activateForLanguage(this.#languageId(document.resource!));
		// Its tab became active before the text was there: the hosts learn of the editor now.
		if (this.app.editorArea.activeDocument === document) this.#onActiveEditor();
	}

	#onContent(document: EditorDocument) {
		if (!document.resource || !Object.keys(this.#hosts).length) return;
		this.#dirtyDocuments.add(document.id);
		clearTimeout(this.#syncTimer);
		this.#syncTimer = setTimeout(() => this.#flushDocuments(), 120);
	}

	/** Sends the changes typed since the last sync. Called before every request, so answers fit the text. */
	#flushDocuments() {
		clearTimeout(this.#syncTimer);
		const ids = [...this.#dirtyDocuments];
		this.#dirtyDocuments.clear();
		for (const id of ids) {
			const document = this.app.documents.get(id);
			const text = this.#textDocument(document);
			if (!document || !text) continue;
			const key = keyOf(text.path);
			const lf = text.model.text.replace(/\r\n/g, '\n');
			for (const host of Object.values(this.#hosts)) {
				if (!host) continue;
				const synced = host.documents.get(key);
				if (!synced) {
					this.#syncDocument(host, document);
					continue;
				}
				const change = textChange(synced.text, lf);
				if (!change) continue;
				synced.text = lf;
				synced.version++;
				host.connection.post({ type: 'docChange', path: text.path, version: synced.version, changes: [change], dirty: document.dirty });
			}
		}
	}

	#onSaved(documentId: string) {
		const document = this.app.documents.get(documentId);
		if (!document?.resource) return;
		this.#dirtyDocuments.add(documentId);
		this.#flushDocuments();
		for (const host of Object.values(this.#hosts)) if (host?.documents.has(keyOf(document.resource))) host.connection.post({ type: 'docSave', path: document.resource });
	}

	#onClosed() {
		const open = new Set(this.app.documents.all().flatMap((d) => (d.resource ? [keyOf(d.resource)] : [])));
		for (const host of Object.values(this.#hosts)) {
			if (!host) continue;
			for (const key of [...host.documents.keys()]) {
				if (open.has(key)) continue;
				host.documents.delete(key);
				host.connection.post({ type: 'docClose', path: key });
			}
		}
	}

	#onActiveEditor() {
		const document = this.app.editorArea.activeDocument;
		const text = this.#textDocument(document);
		if (text) {
			for (const host of Object.values(this.#hosts)) if (host) this.#syncDocument(host, document!);
			this.#activateForLanguage(this.#languageId(text.path));
		}
		this.#sendEditor(text?.path);
	}

	#sendEditor(path: string | undefined, tries = 0) {
		const view = this.app.editorArea.activeViewId ? codeView(this.app.editorArea.activeViewId) : undefined;
		const active = this.app.editorArea.activeDocument?.resource;
		// The tab is there but its editor has not mounted yet: try again shortly.
		if (path && !view && active && samePath(active, path) && tries < 30) {
			setTimeout(() => this.#sendEditor(path, tries + 1), 100);
			return;
		}
		let data: EditorData | null = null;
		if (path && view && active && samePath(active, path)) {
			const doc = view.state.doc;
			const at = (offset: number): [number, number] => {
				const line = doc.lineAt(offset);
				return [line.number - 1, offset - line.from];
			};
			data = {
				path,
				selections: view.state.selection.ranges.map((r) => [...at(r.anchor), ...at(r.head)] as RangeData),
				tabSize: view.state.tabSize,
				insertSpaces: !view.state.facet(indentUnit).includes('\t')
			};
		}
		for (const host of Object.values(this.#hosts)) {
			if (!host) continue;
			if (data && !host.documents.has(keyOf(data.path))) {
				const document = this.#documentOf(data.path);
				if (!document || !this.#syncDocument(host, document)) continue;
			}
			if (!data && !host.editor) continue;
			host.editor = data?.path;
			this.#flushDocuments();
			host.connection.post({ type: 'editor', editor: data });
		}
	}

	// ---- language features ----------------------------------------------------------------

	#provider(host: Host): LanguageFeatureProvider {
		const ask = async <T>(feature: Feature, path: string | undefined, position?: [number, number], argument?: unknown): Promise<T | null> => {
			if (!host.loaded.size) return null;
			if (path) {
				const document = this.#documentOf(path);
				if (!document || !this.#syncDocument(host, document)) return null;
			}
			this.#flushDocuments();
			try {
				return (await this.#request(host, { type: 'provide', feature, path, position, argument, requestId: 0 })) as T | null;
			} catch {
				return null;
			}
		};
		const kind = host.connection.kind;
		return {
			id: `vscode-${kind}`,
			handles: (path) => this.#hosts[kind] === host && [...host.loaded].some((id) => this.statusOf(id).state === 'active') && !!this.#documentOf(path),
			renderMarkdown: (markdown) => DOMPurify.sanitize(renderMarkdown(markdown.replace(/\$\([a-z0-9-~]+\)/g, '')).html, { FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'script', 'img'] }),
			definition: async (path, position, which) => (await ask<LocationData[]>(which, path, position)) ?? [],
			references: async (path, position) => (await ask<LocationData[]>('references', path, position, true)) ?? [],
			hover: async (path, position) => {
				const hover = await ask<HoverData>('hover', path, position);
				return hover ? { markdown: hover.contents, range: hover.range } : null;
			},
			completion: async (path, position, trigger) => {
				const result = await ask<{ items: CompletionData[]; incomplete: boolean }>('completion', path, position, { triggerCharacter: trigger });
				if (!result) return null;
				const items: CodeCompletion[] = result.items.map((item) => ({
					...item,
					resolve: () => ask<{ detail?: string; documentation?: string; additionalEdits?: EditData[] }>('resolveCompletion', undefined, undefined, item.index)
				}));
				return { items, incomplete: result.incomplete };
			},
			completionTriggers: () => host.triggers,
			symbols: async (path) => (await ask<SymbolData[]>('documentSymbols', path)) ?? [],
			workspaceSymbols: async (query) => (await ask<SymbolData[]>('workspaceSymbols', undefined, undefined, query)) ?? [],
			prepareRename: (path, position) => ask('prepareRename', path, position),
			rename: (path, position, newName) => ask('rename', path, position, newName),
			format: (path, options) => ask<EditData[]>('formatting', path, undefined, options),
			signatureHelp: (path, position, trigger) => ask<SignatureData>('signatureHelp', path, position, { triggerCharacter: trigger })
		};
	}

	// ---- messages from the hosts ----------------------------------------------------------

	async #onMessage(host: Host, message: FromHost): Promise<void> {
		const kind = host.connection.kind;
		switch (message.type) {
			case 'ready':
				return;
			case 'result': {
				const waiting = host.pending.get(message.requestId);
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
			case 'diagnostics': {
				const owner = `${kind}:${message.owner}:`;
				if (message.clear) {
					diagnostics.clearOwner(owner);
					return;
				}
				for (const [path, items] of message.entries) diagnostics.set(owner, path, items);
				return;
			}
			case 'decorationType':
				decorations.setType(message.key, message.style);
				return;
			case 'decorations':
				decorations.set(message.path, message.key, message.ranges);
				return;
			case 'completionTriggers':
				host.triggers = message.characters;
				return;
			case 'call': {
				let value: unknown;
				let error: string | undefined;
				try {
					value = await this.#handle(message.method, message.args);
				} catch (e) {
					error = nativeErrorMessage(e);
				}
				if (message.requestId) host.connection.post({ type: 'result', requestId: message.requestId, value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)), error });
				else if (error) this.app.log.warn(`Extension host call ${message.method} failed: ${error}`);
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
				const picked = await app.quickInput.show({ placeholder, items: items.map((item, i) => ({ id: String(i), label: item.label.replace(/\$\([^)]+\)\s*/g, ''), description: item.description })), matchOnDescription: true });
				return picked ? Number(picked.id) : undefined;
			}
			case 'inputBox': {
				const o = (args[0] ?? {}) as { prompt?: string; value?: string; placeHolder?: string; password?: boolean; title?: string };
				return app.dialogs.prompt({ title: o.title ?? o.prompt ?? 'Input', message: o.title ? o.prompt : undefined, placeholder: o.placeHolder, value: o.value, password: o.password });
			}
			case 'openDialog': {
				const o = (args[0] ?? {}) as { folder?: boolean; title?: string };
				return o.folder ? pickFolder(o.title) : pickOpenPath({ title: o.title ?? 'Open' });
			}
			case 'saveDialog':
				return pickSavePath({ title: ((args[0] ?? {}) as { title?: string }).title ?? 'Save' });
			case 'output':
				app.logs.scoped(`ext:${str(0)}`)[str(1) === 'error' ? 'error' : str(1) === 'warn' ? 'warn' : 'info'](str(2));
				return undefined;
			case 'showOutput':
				return app.run('workbench.showOutput').catch(() => undefined);
			case 'statusBar': {
				const item = args[0] as { id: string; visible: boolean; text: string; tooltip?: string; command?: string; args?: unknown[]; left: boolean; priority: number };
				this.#statusItems.get(item.id)?.dispose();
				this.#statusItems.delete(item.id);
				if (item.visible) {
					// "$(icon)" codicons have no CreaCore icon; their names are dropped.
					const text = item.text.replace(/\$\([^)]+\)\s*/g, '').trim();
					if (text) this.#statusItems.set(item.id, app.statusBar.register({ id: `vscode.${item.id}`, alignment: item.left ? 'left' : 'right', priority: item.priority, text: () => text, tooltip: item.tooltip ? () => item.tooltip! : undefined, command: item.command, args: item.args }));
				}
				return undefined;
			}
			case 'progress': {
				const [id, text] = args as [string, string | null];
				this.#progress.get(id)?.dispose();
				this.#progress.delete(id);
				if (text) this.#progress.set(id, app.statusBar.register({ id: `vscode.progress.${id}`, alignment: 'left', priority: 500, text: () => text.replace(/\$\([^)]+\)\s*/g, '') }));
				return undefined;
			}
			case 'executeCommand': {
				const [command, commandArgs] = args as [string, unknown[]];
				const mapped = BUILTIN_COMMANDS[command] ?? command;
				if (!app.commands.get(mapped)) {
					app.log.info(`An extension ran "${command}", which CreaCore does not have`);
					return undefined;
				}
				return app.run(mapped, ...(commandArgs ?? []));
			}
			case 'updateSetting': {
				const next = { ...this.#settings() };
				if (args[1] === undefined) delete next[str(0)];
				else next[str(0)] = args[1];
				app.settings.set('vscode.settings', next);
				return undefined;
			}
			case 'openFile': {
				const range = args[1] as RangeData | undefined;
				if (range) await openLocation(app, { path: str(0), range });
				else await app.run('file.openPath', str(0));
				return undefined;
			}
			case 'reveal': {
				const view = this.#viewOf(str(0));
				if (view) {
					const r = args[1] as RangeData;
					const doc = view.state.doc;
					const at = (l: number, c: number) => (l >= doc.lines ? doc.length : Math.min(doc.line(l + 1).from + c, doc.line(l + 1).to));
					reveal(view, at(r[0], r[1]), at(r[2], r[3]));
				}
				return undefined;
			}
			case 'setSelections': {
				const view = this.#viewOf(str(0));
				const ranges = args[1] as RangeData[];
				if (view && ranges.length) {
					const doc = view.state.doc;
					const at = (l: number, c: number) => (l >= doc.lines ? doc.length : Math.min(doc.line(l + 1).from + c, doc.line(l + 1).to));
					const { EditorSelection } = await import('@codemirror/state');
					view.dispatch({ selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(at(r[0], r[1]), at(r[2], r[3])))), scrollIntoView: true });
				}
				return undefined;
			}
			case 'showLocations':
				await showLocations(app, args[2] as CodeLocation[], 'Locations', 'Nothing found');
				return undefined;
			case 'readDocument': {
				const path = str(0);
				const open = this.#documentOf(path);
				const text = open?.model instanceof TextFileModel ? open.model.text : await readText(path);
				return { path, languageId: this.#languageId(path), version: 1, text: text.replace(/\r\n/g, '\n'), dirty: !!open?.dirty, eol: text.includes('\r\n') ? 'crlf' : 'lf' } satisfies DocumentData;
			}
			case 'applyEdits': {
				const edits = (args[0] ?? []) as EditData[];
				const ok = await applyCodeEdits(app, edits);
				// The host sees the result before the extension's `applyEdit` resolves.
				for (const d of app.documents.all()) if (d.resource && edits.some((e) => samePath(e.path, d.resource!))) this.#dirtyDocuments.add(d.id);
				this.#flushDocuments();
				return ok;
			}
			case 'saveDocument': {
				const document = this.#documentOf(str(0));
				if (!document) return false;
				await app.documents.save(document.id);
				return true;
			}
			case 'saveAll': {
				for (const d of app.documents.all()) if (d.dirty && d.resource) await app.documents.save(d.id).catch(() => undefined);
				return true;
			}
			case 'findFiles': {
				const [pattern, exclude, max] = args as [{ pattern: string; base?: string }, string | undefined, number];
				const root = pattern.base ?? app.project.root;
				if (!root) return [];
				const files = pattern.base && !samePath(pattern.base, app.project.root ?? '') ? (await listFiles(root, {}, 20_000).catch(() => ({ files: [] as string[] }))).files : await this.#files(root);
				const sep = root.includes('\\') ? '\\' : '/';
				return files
					.filter((f) => matchGlob(pattern.pattern, f) && !(exclude && matchGlob(exclude, f)))
					.slice(0, max || 2000)
					.map((f) => `${root.replace(/[\\/]$/, '')}${sep}${f.replace(/\//g, sep)}`);
			}
			case 'languages':
				return [...new Set(['plaintext', 'typescript', 'typescriptreact', 'javascript', 'javascriptreact', 'json', 'jsonc', 'html', 'css', 'scss', 'less', 'markdown', 'python', 'rust', 'go', 'java', 'c', 'cpp', 'csharp', 'php', 'ruby', 'shellscript', 'yaml', 'xml', 'sql', 'svelte', 'vue', ...contributedLanguages(this.#enabled().map((e) => e.manifest)).map((l) => l.id)])];
			case 'fs.readFile':
				return Array.from(new Uint8Array(await readBytes(str(0))));
			case 'fs.writeFile':
				// Text only for now: bytes are written as UTF-8.
				await writeText(str(0), new TextDecoder().decode(new Uint8Array(args[1] as number[])));
				return undefined;
			case 'fs.stat': {
				const entry = await statPath(str(0));
				if (!entry) throw new Error(`EntryNotFound (FileSystemError): ${str(0)}`);
				return { type: entry.isDir ? 2 : 1, size: entry.size, mtime: entry.modified ?? 0, ctime: entry.modified ?? 0 };
			}
			case 'fs.readDirectory':
				return (await listDir(str(0))).map((e) => [e.name, e.isDir ? 2 : 1]);
			case 'fs.createDirectory':
				return createPath(str(0), true);
			case 'fs.delete':
				return deletePaths([str(0)], false);
			case 'fs.rename':
				return renamePath(str(0), str(1));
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

	#viewOf(path: string) {
		for (const viewId of this.app.editorArea.viewIds) {
			const doc = this.app.editorArea.documentOfView(viewId);
			if (doc?.resource && samePath(doc.resource, path)) return codeView(viewId);
		}
		return undefined;
	}

	// ---- Node.js ----------------------------------------------------------------------

	/** Lets the user choose the Node.js for extensions (and restarts them with it). */
	async chooseNode(): Promise<void> {
		this.#askedForNode = true;
		const path = await pickNode(this.app);
		if (!path) return;
		this.#nodeLookup = undefined;
		this.node = await this.#node('');
		const waiting = this.installed.filter((e) => this.isEnabled(e.id) && e.manifest.main && this.statusOf(e.id).state === 'failed');
		for (const ext of waiting) void this.activate(ext.id).catch(() => undefined);
	}

	// ---- install, update, remove ----------------------------------------------------

	async install(namespace: string, name: string): Promise<InstalledExtension> {
		const installed = await registry.install(namespace, name);
		await this.#afterInstall(installed);
		const compat = compatibility(installed.manifest, nodeAvailable());
		this.app.notifications.success(`Installed ${installed.manifest.displayName ?? installed.manifest.name}`, compat.summary);
		return installed;
	}

	async installFile(path: string): Promise<InstalledExtension> {
		const installed = await registry.installFile(path);
		await this.#afterInstall(installed);
		return installed;
	}

	async #afterInstall(installed: InstalledExtension) {
		await this.#restartIfLoaded(installed.id);
		await this.refresh();
		// A Node.js extension: make sure there is a Node.js (asks now, not at first use).
		if (installed.manifest.main && nodeAvailable() && !(await (this.#nodeLookup ??= resolveNode(this.app)))) {
			this.#askedForNode = true;
			if (await pickNode(this.app, `"${installed.manifest.displayName ?? installed.manifest.name}" needs Node.js.`)) this.#nodeLookup = undefined;
		}
		const events = installed.manifest.activationEvents ?? [];
		if (this.isEnabled(installed.id) && this.runnable(installed.manifest) && events.some((e) => e === '*' || e === 'onStartupFinished')) void this.activate(installed.id).catch(() => undefined);
		void this.#activateForWorkspace();
		this.#onActiveEditor();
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

	/** Restarts the extension hosts and reads the installed extensions again. */
	async restart(): Promise<void> {
		const active = Object.entries(this.status)
			.filter(([, s]) => s.state === 'active')
			.map(([id]) => id);
		this.#dropHost('web');
		this.#dropHost('node');
		this.#activations.clear();
		for (const store of this.#contributions.values()) store.dispose();
		this.#contributions.clear();
		await this.refresh();
		for (const id of active) if (this.isEnabled(id)) void this.activate(id).catch(() => undefined);
		this.#onActiveEditor();
	}

	/** Code cannot be unloaded from a host: it restarts without the extension. */
	async #restartIfLoaded(id: string): Promise<void> {
		const host = this.#hostOf(id);
		if (!host) return;
		this.#contributions.get(id)?.dispose();
		this.#contributions.delete(id);
		const kind = host.connection.kind;
		const others = [...host.loaded].filter((x) => x !== id && this.statusOf(x).state === 'active');
		this.#dropHost(kind);
		for (const other of others) void this.activate(other).catch(() => undefined);
	}

	dispose(): void {
		this.#dropHost('web');
		this.#dropHost('node');
		for (const item of [...this.#statusItems.values(), ...this.#progress.values()]) item.dispose();
		for (const store of this.#contributions.values()) store.dispose();
		this.#contributions.clear();
		this.#disposables.dispose();
		clearTimeout(this.#syncTimer);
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
	'editor.action.goToDeclaration': 'editor.goToDefinition',
	'editor.action.revealDefinition': 'editor.goToDefinition',
	'editor.action.goToImplementation': 'editor.goToImplementation',
	'editor.action.goToReferences': 'editor.findReferences',
	'editor.action.referenceSearch.trigger': 'editor.findReferences',
	'editor.action.rename': 'editor.renameSymbol',
	'editor.action.formatDocument': 'editor.formatDocument',
	'workbench.actions.view.problems': 'editor.showProblems',
	'workbench.action.gotoSymbol': 'editor.goToSymbol',
	'workbench.action.showAllSymbols': 'editor.goToWorkspaceSymbol',
	'workbench.action.gotoLine': 'editor.goToLine'
};


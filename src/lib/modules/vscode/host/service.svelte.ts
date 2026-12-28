import { t } from '#lib/i18n/index.ts';
import DOMPurify from 'dompurify';
import { indentUnit } from '@codemirror/language';
import type { Text } from '@codemirror/state';
import type { Application } from '#lib/app/application.svelte.ts';
import { isLivePath } from '#lib/app/remote-fs.ts';
import { openFile } from '#lib/app/editor-resolver.ts';
import { openExternalUrl, pickOpenPath, pickSavePath } from '#lib/app/native.ts';
import { gitModel } from '#lib/modules/git/state.svelte.ts';
import { createPath, deletePaths, git, listDir, listFiles, nativeErrorMessage, pickFolder, readBytes, readText, renamePath, statPath, writeBytes } from '#lib/app/native-project.ts';
import { DisposableStore, toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import type { MenuEntry } from '#lib/core/menus/menu-registry.ts';
import { basename, dirname, samePath } from '#lib/core/paths/paths.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { isTauri } from '#lib/core/platform/platform.ts';
import { renderMarkdown } from '#lib/modules/markdown/render.ts';
import { addressOpeners, applyCodeEdits, openLocation, showLocations } from '#lib/modules/text-files/code/commands.ts';
import { decorations, diagnostics, registerLanguageFeatures, type CodeCompletion, type CodeLocation, type CodeRange, type DecoratedRange, type LanguageFeatureProvider } from '#lib/modules/text-files/code/features.svelte.ts';
import { insertSnippet, onEditorActivity } from '#lib/modules/text-files/code/intelligence.svelte.ts';
import { reveal } from '#lib/modules/text-files/code/navigation.ts';
import { codeView } from '#lib/modules/text-files/code/views.ts';
import { fits, parseSnippets, type Snippet } from '#lib/modules/snippets/snippets.ts';
import { fileDocument, TEXT_FILE_TYPE } from '#lib/modules/text-files/index.ts';
import { TextFileModel } from '#lib/modules/text-files/model.svelte.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { languagesChanged, registerLanguages, type CodeLanguage } from '#lib/modules/text-files/code/languages.ts';
import { matchGlob } from '../glob';
import { contributedGrammars, GrammarSet, languageDetails, type LanguageConfiguration } from '../grammars';
import { contributedLanguages, languageIdOf } from '../languages';
import { compatibility, keybinding, localize, parseJsonc } from '../manifest';
import { openExtensionDetails } from '../index';
import * as registry from '../registry';
import type { ExtensionManifest, InstalledExtension } from '../registry';
import { resolveTheme, schemeOf, themeTokens, type VsTheme } from '../themes';
import { startNodeHost, startWebHost, type HostConnection, type HostKind } from './connection';
import { nodeAvailable, pickNode, resolveNode } from './node.svelte';
import { textChange } from './text-change';
import { isTrusted } from './trust';
import { splitLabel } from '../codicons';
import { Uri } from './types';
import type { CodeActionData, CodeLensData, ColorData, CompletionData, DocumentData, DocumentLinkData, EditData, EditorData, Feature, FromHost, HostState, HoverData, InlayHintData, LocationData, RangeData, RepositoryData, SemanticTokensData, SignatureData, SymbolData, ToHost } from './protocol';
import { builtinCommand, builtinCommandIds, type BuiltinContext } from './builtin-commands';
import { ExtensionViews, type HostLink, type ManifestMenuItem, type WebviewState } from './views.svelte';
import { CustomEditorModel, customDocument, customEditorsOf, fitsSelector, reachable } from '../custom-editor.svelte';
import { CUSTOM_CHOICE, CUSTOM_EDITOR, DIFF_EDITOR } from './webview-type';
import { WhenBridge, type Subject } from './when-bridge';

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
/** Servers answer in turn, and can be busy with a big folder first. The editor shows that it waits. */
const HOVER_TIMEOUT = 120_000;
/** In a link of this session's scheme: a file, where no command has a name like it. */
const FILE_LINK = 'creacore.file';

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
	/** The last request per feature and file, cancelled by the next. */
	latest: Map<string, number>;
	/** Editors to tell when lenses, hints and the like changed. */
	refresh: Set<() => void>;
	link: HostLink;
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
	/**
	 * Links that run commands carry this scheme, new in every session. Only the
	 * hosts write it, and only into text the extension marked as trusted.
	 */
	readonly #commandScheme = `cccommand${crypto.randomUUID().replace(/-/g, '')}`;
	readonly when: WhenBridge;
	readonly views: ExtensionViews;
	#snippets = new Map<string, Snippet[]>();
	#progressPopups = new Map<string, { done(): void; report(p: { fraction?: number; message?: string }): void }>();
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
		this.when = d.add(new WhenBridge(app, { languageOf: (path) => this.#languageId(path), setting: (key) => this.#settings()[key] ?? this.#declaredDefaults()[key] }, () => this.views.version++));
		this.views = d.add(
			new ExtensionViews(
				app,
				this.when,
				async (id) => {
					await this.activate(id);
					const host = this.#hostOf(id);
					if (!host) throw new Error('Its extension is not running');
					return host.link;
				},
				(command, args) => this.#runAny(command, args),
				(markdown) => this.#renderMarkdown(markdown.replace(/\]\(\s*command:/gi, `](${this.#commandScheme}:`)),
				(href) => {
					if (this.#followCommand(href)) return true;
					if (/^(https?|mailto):/i.test(href)) void openExternalUrl(href);
					return true;
				}
			)
		);
		this.#builtins = {
			app,
			views: this.views,
			installed: () => this.installed,
			install: (namespace, name) => this.install(namespace, name),
			openDetails: (namespace, name) => openExtensionDetails(app, namespace, name)
		};
		d.add(registerLanguageFeatures(this.#snippetProvider()));
		d.add(
			toDisposable(
				$effect.root(() => {
					$effect(() => this.#broadcast({ type: 'state', state: { repositories: this.#repositories() } }));
				})
			)
		);
		d.add(registerLanguages((path, own) => this.#language(path, own)));
		const openAddress = (location: CodeLocation) => this.#openAddress(location);
		addressOpeners.add(openAddress);
		d.add(toDisposable(() => addressOpeners.delete(openAddress)));
		// Extensions may clean up a file before it is written (format on save, final newline).
		const before = app.documents.beforeSave;
		const beforeSave = async (path: string) => {
			await before?.(path);
			await this.#willSave(path).catch(() => undefined);
		};
		app.documents.beforeSave = beforeSave;
		d.add(toDisposable(() => app.documents.beforeSave === beforeSave && (app.documents.beforeSave = before)));
		d.add(app.events.on('editor:activeChanged', () => (this.when.update(), this.#onActiveEditor())));
		d.add(onEditorActivity(({ path }) => this.#sendEditor(path)));
		d.add(app.events.on('document:opened', ({ documentId }) => this.#whenLoaded(documentId)));
		d.add(app.events.on('document:saved', ({ documentId }) => this.#onSaved(documentId)));
		d.add(app.events.on('document:closed', () => this.#onClosed()));
		d.add(app.documents.onDidChangeContent((document) => this.#onContent(document)));
		d.add(app.events.on('theme:changed', ({ scheme }) => this.#broadcast({ type: 'state', state: { colorScheme: scheme } })));
		d.add(
			app.events.on('project:changed', ({ root }) => {
				this.#fileList = undefined;
				if (root && this.#hosts.node && !this.#trusts(root)) {
					// They would look around in it by themselves.
					this.#dropHost('node');
					this.#activateAtStart();
					this.#retryCustom((problem) => problem.until === 'running');
				}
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
				if (e.keys.includes('vscode.grammars')) languagesChanged();
				if (e.keys.includes('vscode.disabledExtensions')) void (this.disabled.some((id) => this.#hostOf(id)) ? this.restart() : this.refresh());
				if (e.keys.includes('vscode.trustedFolders') || e.keys.includes('vscode.askTrust')) this.#trustChanged();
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
		this.#activateAtStart();
		void this.#activateForWorkspace();
		this.#onActiveEditor();
	}

	#enabled(): InstalledExtension[] {
		return this.installed.filter((e) => this.isEnabled(e.id) && this.runnable(e.manifest));
	}

	/** Extensions whose manifest counts: also those that have no code, or none that runs here. */
	#declaring(): InstalledExtension[] {
		return this.installed.filter((e) => this.isEnabled(e.id));
	}

	// ---- highlighting ----------------------------------------------------------------

	#grammars = new GrammarSet([], registry.readText);

	/** The language of a file by an extension's grammar, where that is better than the editor's own. */
	#language(path: string, own: CodeLanguage | undefined): CodeLanguage | undefined {
		const mode = this.app.settings.get('vscode.grammars');
		if (mode === 'off' || (own && !own.basic && mode !== 'always')) return undefined;
		const id = this.#languageId(path);
		const grammars = this.#grammars;
		if (!grammars.has(id)) return undefined;
		const { label, configuration } = languageDetails(this.#declaring(), id);
		const read = async () => (configuration ? (parseJsonc(await registry.readText(configuration.extension, registry.normalize(configuration.path))) as LanguageConfiguration) : undefined);
		return { id, label: label ?? own?.label ?? id, load: () => grammars.language(id, read, own?.load) };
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
		this.#grammars = new GrammarSet(contributedGrammars(this.#declaring()), registry.readText);
		languagesChanged();
		this.loaded = true;
		this.#retryCustom((problem) => !!problem.until);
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

		/** The app's key for a condition, kept until the extension goes. */
		const condition = (when: string | undefined, subject?: Subject): string | undefined => {
			if (!when) return undefined;
			const bound = this.when.key(when, subject);
			store.add(bound);
			return bound.key;
		};
		const keys = new Map<string, string[]>();
		const os = /mac/i.test(navigator.platform) ? 'mac' : /linux/i.test(navigator.platform) ? 'linux' : 'win';
		(Array.isArray(contributes.keybindings) ? (contributes.keybindings as { command?: string; key?: string; win?: string; mac?: string; linux?: string; when?: string; args?: unknown }[]) : []).forEach((k, i) => {
			const key = keybinding(k[os] ?? k.key);
			if (!k.command || !key) return;
			if (!k.when && k.args === undefined) {
				keys.set(k.command, [...(keys.get(k.command) ?? []), key]);
				return;
			}
			// A shortcut with a condition is a hidden command of its own, so it only takes the key when it holds.
			const command = k.command;
			store.add(this.app.commands.register({ id: `vscode.key.${ext.id}.${i}`, title: `${command} (shortcut)`, category: label, keybinding: key, when: condition(k.when), hideFromPalette: true, owner: 'vscode', handler: () => this.#runAny(command, k.args === undefined ? [] : [k.args]) }));
		});
		const menus = (contributes.menus ?? {}) as Record<string, ManifestMenuItem[]>;
		// "false" there hides commands that only make sense from a menu.
		const palette = new Map((Array.isArray(menus.commandPalette) ? menus.commandPalette : []).map((m) => [m.command, m.when]));
		const commands = Array.isArray(contributes.commands) ? (contributes.commands as { command?: string; title?: string; category?: string; icon?: unknown; enablement?: string }[]) : [];
		for (const c of commands) {
			if (!c.command || this.app.commands.get(c.command)) continue;
			try {
				store.add(
					this.app.commands.register({
						id: c.command,
						title: typeof c.title === 'string' ? c.title.replace(/\$\([^)]+\)\s*/g, '') : c.command,
						category: c.category ?? label,
						icon: this.views.icon(ext.id, c.icon),
						keybinding: keys.get(c.command),
						enablement: condition(c.enablement),
						hideFromPalette: palette.get(c.command) === 'false',
						owner: 'vscode',
						handler: (...args: unknown[]) => this.runCommand(ext.id, c.command!, this.#menuArguments(args))
					})
				);
			} catch (error) {
				this.app.log.warn(`${ext.id}: command ${c.command}: ${nativeErrorMessage(error)}`);
			}
		}
		if (commands.length) contributed.push(t(`${commands.length} command${commands.length === 1 ? '' : 's'}`));
		const submenus = new Map((Array.isArray(contributes.submenus) ? (contributes.submenus as { id?: string; label?: string }[]) : []).map((s) => [s?.id, s?.label]));
		const menuEntries = (list: ManifestMenuItem[] | undefined, menu: string, subject: Subject, depth: number): MenuEntry[] =>
			(Array.isArray(list) ? list : []).flatMap((m): MenuEntry[] => {
				const [group, order] = (m?.group ?? '').split('@');
				const place = { menu, group: `8_${ext.id}_${group}`, order: Number(order) || 0, when: condition(m?.when, subject) };
				if (m?.command) return [{ ...place, command: m.command, args: [{ $menu: subject }] }];
				if (!m?.submenu || depth > 3) return [];
				// The same submenu in two places tells its commands about different files.
				const submenu = `vscode.${ext.id}.${m.submenu}.${menu}`;
				return [{ ...place, submenu, title: submenus.get(m.submenu) ?? m.submenu }, ...(submenuDone.has(submenu) ? [] : (submenuDone.add(submenu), menuEntries(menus[m.submenu], submenu, subject, depth + 1)))];
			});
		const submenuDone = new Set<string>();
		const places: [string, string, Subject][] = [['editor/title', 'editor/title', 'editor'], ['editor/title/run', 'editor/title', 'editor'], ['editor/context', 'editor/context', 'editor'], ['editor/title/context', 'editor/tab/context', 'editor'], ['explorer/context', 'explorer/context', 'explorer']];
		for (const [from, menu, subject] of places) {
			store.add(this.app.menus.registerItems(menuEntries(menus[from], menu, subject, 0)));
		}
		const views = this.views.contribute(ext, store);
		if (views) contributed.push(t(`${views} view${views === 1 ? '' : 's'}`));
		await this.#loadSnippets(ext, contributes.snippets, store);
		const editors = this.runnable(ext.manifest) ? customEditorsOf(ext.manifest) : [];
		for (const editor of editors) {
			const { app } = this;
			const typeId = `${CUSTOM_CHOICE}${editor.viewType}`;
			if (app.editors.get(typeId)) continue;
			const mode = () => app.settings.get('vscode.customEditors');
			// How the editor is chosen for a file; its tabs are of one type for all of them.
			store.add(
				app.editors.register({
					typeId,
					label: editor.displayName ?? label,
					owner: 'vscode',
					component: () => import('../CustomEditor.svelte'),
					files: {
						extensions: [],
						matches: (path) => reachable(app, path) && fitsSelector(editor.selector, path),
						get priority() {
							return editor.priority === 'option' || mode() === 'manual' ? ('option' as const) : ('default' as const);
						},
						get order() {
							return mode() === 'always' ? -0.9 : 0.5;
						},
						open: async (path) => customDocument(app, { viewType: editor.viewType, path })
					}
				})
			);
		}
		if (editors.length) contributed.push(t(`${editors.length} editor${editors.length === 1 ? '' : 's'} for files`));
		if (contributes.configuration) contributed.push('Settings');
		if (Array.isArray(contributes.languages) && contributes.languages.length) contributed.push('Languages');
		if (Array.isArray(contributes.grammars) && contributes.grammars.length) contributed.push('Highlighting');
		if (Array.isArray(contributes.snippets) && contributes.snippets.length) contributed.push('Snippets');
		this.#setStatus(ext.id, { contributed });
	}

	/** What a menu gives its commands, as VS Code would: the file, and all chosen files. */
	#menuArguments(args: unknown[]): unknown[] {
		const from = (args.at(-1) as { $menu?: Subject } | undefined)?.$menu;
		if (!from) return args;
		const uri = (path: unknown) => ({ $uri: String(path) });
		if (from === 'explorer') {
			const path = args[0] ?? this.app.project.root;
			return path ? [uri(path), (Array.isArray(args[1]) && args[1].length ? (args[1] as unknown[]) : [path]).map(uri)] : [];
		}
		const path = (typeof args[0] === 'string' ? this.app.editorArea.documentOfView(args[0]) : this.app.editorArea.activeDocument)?.resource;
		return path ? [uri(path)] : [];
	}

	async #loadSnippets(ext: InstalledExtension, list: unknown, store: DisposableStore): Promise<void> {
		if (!Array.isArray(list)) return;
		const byLanguage = new Map<string, Snippet[]>();
		for (const { language, path } of list as { language?: string; path?: string }[]) {
			if (!path) continue;
			try {
				const found = parseSnippets(parseJsonc(await registry.readText(ext.id, registry.normalize(path))));
				byLanguage.set(language ?? '', [...(byLanguage.get(language ?? '') ?? []), ...found]);
			} catch (error) {
				this.app.log.warn(`${ext.id}: snippets ${path} could not be read: ${nativeErrorMessage(error)}`);
			}
		}
		for (const [language, snippets] of byLanguage) this.#snippets.set(`${ext.id}\n${language}`, snippets);
		store.add(toDisposable(() => byLanguage.forEach((_, language) => this.#snippets.delete(`${ext.id}\n${language}`))));
	}

	#snippetProvider(): LanguageFeatureProvider {
		const find = (path: string) => {
			const language = this.#languageId(path);
			return [...this.#snippets].flatMap(([key, list]) => {
				const wanted = key.split('\n')[1];
				return !wanted || wanted === language ? list.filter((s) => fits(s, path) || s.scope?.split(',').some((x) => x.trim() === language)) : [];
			});
		};
		return {
			id: 'vscode-snippets',
			handles: (path) => this.#snippets.size > 0 && find(path).length > 0,
			renderMarkdown: (text) => {
				const pre = document.createElement('pre');
				pre.textContent = text;
				return pre.outerHTML;
			},
			completion: async (path) => ({ items: find(path).map((s) => ({ label: s.prefix, kind: 14, detail: s.description ?? s.name, documentation: s.body, insertText: s.body, snippet: true })) })
		};
	}

	/** Runs a command of the app, an extension's manifest, or one only its host knows. */
	async #runAny(command: string, args: unknown[]): Promise<unknown> {
		try {
			const result = await this.#execute(command, args);
			if (result.found) return result.value;
			this.app.log.info(`"${command}" is not available`);
			this.app.notifications.info('CreaCore does not have this command yet', command);
		} catch (error) {
			this.app.reportError(error, `${command} failed`);
		}
		return undefined;
	}

	/**
	 * Finds what runs a command: something of VS Code itself, an extension
	 * that declares it, CreaCore, or a host whose extensions made it in code.
	 * `from`: the host that asks, which does not have it.
	 */
	async #execute(command: string, args: unknown[], from?: HostKind): Promise<{ found: boolean; value?: unknown }> {
		const builtin = builtinCommand(this.#builtins, command);
		if (builtin) return { found: true, value: await builtin(args) };
		const own = this.app.commands.get(command);
		// Extensions may run a command that is greyed out in the menus.
		const declared = own?.owner === 'vscode' || !own ? this.#ownerOf(command) : undefined;
		if (declared) return { found: true, value: await this.#runOf(declared.id, command, args) };
		if (own) return { found: true, value: await this.app.run(command, ...args) };
		// Those in the sandbox get no way to the ones that can do anything.
		if (from === 'web') return { found: false };
		this.#flushDocuments();
		for (const host of Object.values(this.#hosts)) {
			if (!host || host.link.kind === from) continue;
			try {
				return { found: true, value: await this.#request(host, { type: 'command', command, args: plainArguments(args), requestId: 0 }, 0) };
			} catch (error) {
				if (!nativeErrorMessage(error).endsWith(`"${command}" is not available`)) throw error;
			}
		}
		return { found: false };
	}

	/** The extension that names a command in its manifest, or starts when it is run. */
	#ownerOf(command: string): InstalledExtension | undefined {
		return this.#enabled().find((e) => {
			const { commands } = (e.manifest.contributes ?? {}) as { commands?: { command?: string }[] };
			return (Array.isArray(commands) && commands.some((c) => c?.command === command)) || (!this.#hostOf(e.id) && e.manifest.activationEvents?.includes(`onCommand:${command}`));
		});
	}

	// ---- editors for files ----------------------------------------------------------------

	#customDocuments(): { document: EditorDocument; model: CustomEditorModel }[] {
		return this.app.documents.all().flatMap((document) => (document.model instanceof CustomEditorModel ? [{ document, model: document.model }] : []));
	}

	/** Lets tabs try again whose problem may be over. */
	#retryCustom(over: (problem: NonNullable<CustomEditorModel['problem']>, model: CustomEditorModel) => boolean) {
		for (const { model } of this.#customDocuments()) if (model.problem && over(model.problem, model)) model.problem = undefined;
	}

	#customOwner(viewType: string): InstalledExtension | undefined {
		return this.#enabled().find((e) => customEditorsOf(e.manifest).some((c) => c.viewType === viewType));
	}

	/** Starts the extension of a tab and lets it draw the file. Called when the tab shows. */
	async openCustom(document: EditorDocument): Promise<void> {
		const model = document.model as CustomEditorModel;
		const path = document.resource;
		if (model.opening || model.page || !path) return;
		const ext = this.#customOwner(model.viewType);
		if (!ext) {
			model.problem = { message: `The extension with the editor "${model.viewType}" is not installed, or it is turned off.`, until: 'installed' };
			return;
		}
		const name = ext.manifest.displayName ?? ext.manifest.name;
		const { root } = this.app.project;
		const untrusted = this.#inNode(ext.manifest) ? (root && !this.#trusts(root) ? root : !this.#trusts(path) ? this.#trustFolder(path) : undefined) : undefined;
		if (untrusted) {
			model.problem = { message: `"${name}" shows this file, and can run code that is in this folder. Do not trust a folder from someone you do not know.`, trust: untrusted };
			return;
		}
		model.opening = true;
		const open = () => this.app.documents.get(document.id) === document;
		let page: WebviewState | undefined;
		try {
			const { host, kind, editable } = await this.#customProvider(ext.id, model.viewType);
			if (!open()) return;
			model.kind = kind;
			model.editable = editable;
			if (kind === 'text') {
				if (!model.loaded) {
					const text = await readText(path);
					if (!open()) return;
					model.text = text;
					model.saved.mark(text);
					model.loaded = true;
				} else if (document.dirty) void readText(path).then((text) => model.saved.mark(text), () => undefined);
				if (!this.#syncDocument(host, document)) throw new Error('The file is too large for extensions');
				this.#dirtyDocuments.add(document.id);
				this.#flushDocuments();
			} else if (editable) model.saveAs = (to) => this.#saveCustomCopy(document, to);
			page = this.views.addPage(host.link, document.title);
			model.page = page;
			model.openedAs = path;
			await this.#request(host, { type: 'askUi', name: 'custom.open', args: [model.viewType, page.id, path, model.edited ? model.backup : null], requestId: 0 }, 0);
		} catch (error) {
			// Its host went: `#dropHost` has told the tab.
			if (page && model.page !== page) return;
			if (page) this.views.dropPage(page);
			model.page = undefined;
			model.problem = { message: `${name}: ${nativeErrorMessage(error)}` };
		} finally {
			model.opening = false;
		}
	}

	/** The host of an extension that has registered an editor. Some register it long before they are ready. */
	async #customProvider(id: string, viewType: string): Promise<{ host: Host; kind: 'text' | 'custom'; editable: boolean }> {
		let settled = false;
		let failure: unknown;
		const started = this.activate(id).then(
			() => (settled = true),
			(error: unknown) => {
				failure = error;
				settled = true;
			}
		);
		for (;;) {
			const last = settled;
			const host = this.#hostOf(id);
			const found = host && ((await this.#request(host, { type: 'askUi', name: 'custom.kind', args: [viewType], requestId: 0 }, 60_000)) as { kind: 'text' | 'custom'; editable: boolean } | null);
			if (host && found) return { host, ...found };
			if (last) throw failure ?? new Error('It did not offer its editor');
			await Promise.race([started, new Promise((r) => setTimeout(r, 200))]);
		}
	}

	#askCustom<T>(model: CustomEditorModel, name: string, ...args: unknown[]): Promise<T> {
		const { page } = model;
		const host = page && this.#hosts[page.link.kind];
		if (!host) return Promise.reject(new Error('Its extension is not running'));
		return this.#request(host, { type: 'askUi', name, args: [page.id, ...args], requestId: 0 }, 0) as Promise<T>;
	}

	/** Has an extension write the document it keeps. */
	async saveCustom(document: EditorDocument): Promise<void> {
		const model = document.model as CustomEditorModel;
		if (!model.editable) return;
		// The file was renamed: the extension still knows it by its old name.
		const moved = document.resource && model.openedAs && !samePath(document.resource, model.openedAs) ? document.resource : null;
		model.edited = await this.#askCustom<boolean>(model, 'custom.save', moved);
		if (!model.edited) model.backup = undefined;
	}

	async #saveCustomCopy(document: EditorDocument, to: string): Promise<void> {
		const model = document.model as CustomEditorModel;
		await this.#askCustom(model, 'custom.save', to, true);
		await openFile(this.app, to, `${CUSTOM_CHOICE}${model.viewType}`);
	}

	/** Undoes or redoes the last change in an extension's editor. */
	async stepCustom(document: EditorDocument, back: boolean): Promise<void> {
		const model = document.model as CustomEditorModel;
		if (model.kind === 'custom') {
			if (back ? model.canUndo : model.canRedo) await this.#askCustom(model, back ? 'custom.undo' : 'custom.redo');
			return;
		}
		if (!model.step(back)) return;
		document.dirty = true;
		this.app.documents.notifyContentChanged(document);
	}

	/** An extension's document changed. */
	#customState(id: string, state: { dirty: boolean; undo: boolean; redo: boolean }) {
		const found = this.#customDocuments().find((d) => d.model.page?.id === id);
		if (!found) return;
		const { document, model } = found;
		model.canUndo = state.undo;
		model.canRedo = state.redo;
		model.edited = document.dirty = state.dirty;
		model.backedUp = false;
		const edit = ++model.edits;
		this.app.documents.notifyContentChanged(document);
		if (!state.dirty) return;
		// Kept by the extension, so that a restart does not lose it.
		setTimeout(async () => {
			if (model.edits !== edit || !model.edited) return;
			const backup = await this.#askCustom<string | null>(model, 'custom.backup').catch(() => null);
			if (!backup || !model.edited) return;
			model.backup = backup;
			model.backedUp = model.edits === edit;
			this.app.documents.notifyContentChanged(document);
		}, 1000);
	}

	/** The extension host of these tabs stops. */
	#stopCustom(kind: HostKind) {
		for (const { document, model } of this.#customDocuments()) {
			if (model.page?.link.kind !== kind) continue;
			const lost = model.kind === 'custom' && model.edited && !model.backedUp;
			if (lost && !model.backup) model.edited = document.dirty = false;
			model.page = undefined;
			model.canUndo = model.canRedo = false;
			model.problem = { message: lost ? 'Its extension stopped. The last changes were not saved and are lost.' : 'Its extension stopped.', until: lost ? undefined : 'running' };
		}
	}

	/** A file can be open as code and in an extension's editor: both show the same text. */
	#mirrorText(document: EditorDocument, model: TextFileModel, saved = false) {
		if (!document.resource) return;
		for (const other of this.app.documents.all()) {
			if (other === document || !other.resource || (other.typeId !== CUSTOM_EDITOR && document.typeId !== CUSTOM_EDITOR) || !samePath(other.resource, document.resource)) continue;
			if (!(other.model instanceof TextFileModel) || !other.model.loaded || other.model.readOnly) continue;
			if (other.model.text !== model.text) {
				other.model.text = model.text;
				other.dirty = true;
				this.app.documents.notifyContentChanged(other);
			}
			if (!saved || document.dirty) continue;
			other.dirty = false;
			void this.app.documents.restamp(other);
		}
	}

	readonly #builtins: BuiltinContext;

	/** A class in a library, or other text that only an extension can give. */
	async #openAddress({ path, range }: CodeLocation): Promise<boolean> {
		for (const host of Object.values(this.#hosts)) {
			if (!host) continue;
			const found = (await this.#request(host, { type: 'askUi', name: 'address.read', args: [path], requestId: 0 }, 60_000)) as { title: string; text: string; languageId: string } | null;
			if (!found) continue;
			const model = new TextFileModel(found.text);
			model.readOnly = true;
			const area = this.app.editorArea;
			area.open({ ...fileDocument(this.app, undefined, model, titleOf(found.title, found.languageId), false, TEXT_FILE_TYPE), singletonKey: `vscode.address:${path}` });
			const viewId = area.activeViewId;
			for (let i = 0; i < 40 && !codeView(viewId); i++) await new Promise((r) => setTimeout(r, 25));
			const view = codeView(viewId);
			if (view) reveal(view, ...offsets(view.state.doc, range));
			return true;
		}
		return false;
	}

	/** Lists the tasks extensions offer, or runs the one with a name ("gradle: build"). */
	async runTask(wanted?: string): Promise<void> {
		for (const ext of this.#enabled()) if (Array.isArray(ext.manifest.contributes?.taskDefinitions) && this.#inNode(ext.manifest)) await this.activate(ext.id).catch(() => undefined);
		const host = this.#hosts.node;
		const tasks = host ? ((await this.#request(host, { type: 'askUi', name: 'tasks.list', args: [], requestId: 0 }, 60_000)) as { name: string; source: string; detail?: string }[]) : [];
		if (!host || !tasks.length) {
			this.app.notifications.info('No extension offers tasks here');
			return;
		}
		let index = wanted ? tasks.findIndex((t) => t.name === wanted || `${t.source}: ${t.name}` === wanted) : -1;
		if (index < 0) {
			const picked = await this.app.quickInput.show({ placeholder: 'Task to run', matchOnDescription: true, items: tasks.map((t, i) => ({ id: String(i), label: t.source ? `${t.source}: ${t.name}` : t.name, description: t.detail })) });
			if (!picked) return;
			index = Number(picked.id);
		}
		await this.#request(host, { type: 'askUi', name: 'tasks.run', args: [index], requestId: 0 }, 0);
	}

	/** What extensions may know of the open folder's repositories; null while Git is off. */
	#repositories(): RepositoryData[] | null {
		const model = gitModel();
		if (!model) return null;
		return model.repositories.map((r) => ({
			root: r.root,
			branch: r.status?.branch ?? undefined,
			commit: r.status?.head ?? undefined,
			upstream: r.status?.upstream ?? undefined,
			ahead: r.status?.ahead ?? 0,
			behind: r.status?.behind ?? 0,
			remotes: r.remotes.map(({ name, url }) => ({ name, url }))
		}));
	}

	/** A repository an extension names must be one of the open folder. */
	#repository(root: string): string {
		const found = gitModel()?.repositories.find((r) => samePath(r.root, root));
		if (!found) throw new Error('Not a repository of the open folder');
		return found.root;
	}

	/** Runs the command of a link the hosts made. */
	#followCommand(href: string): boolean {
		const prefix = `${this.#commandScheme}:`;
		if (!href.toLowerCase().startsWith(prefix)) return false;
		const [command, query] = href.slice(prefix.length).split(/\?(.*)/s);
		let args: unknown[] = [];
		if (query) {
			try {
				const value = JSON.parse(decodeURIComponent(query)) as unknown;
				args = Array.isArray(value) ? value : [value];
			} catch {
				this.app.log.info(`The arguments of ${command} could not be read`);
			}
		}
		if (command === FILE_LINK) {
			const [path, line] = args as [string, number];
			void openLocation(this.app, { path, range: [line, 0, line, 0] });
			return true;
		}
		void this.#runAny(decodeURIComponent(command!), args);
		return true;
	}

	/** Safe HTML; of links only web, mail and this session's command links are left. */
	#renderMarkdown(markdown: string): string {
		// Files on this computer open in the editor. Not those on a server: looking there gives it the user's sign-in.
		const files = markdown.replace(/\]\(\s*<?(file:\/\/\/[^\s)>]+)>?/gi, (whole, address: string) => {
			const uri = Uri.parse(address);
			if (uri.authority || uri.path.startsWith('//')) return whole;
			const line = Math.max(0, Number(/^L?(\d+)/i.exec(uri.fragment)?.[1] ?? 1) - 1);
			return `](${this.#commandScheme}:${FILE_LINK}?${encodeURIComponent(JSON.stringify([uri.fsPath, line])).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))}`;
		});
		return DOMPurify.sanitize(renderMarkdown(files.replace(/\$\([a-z0-9-~]+\)/g, '')).html, {
			FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'script', 'img'],
			ALLOWED_URI_REGEXP: new RegExp(`^(?:https?|mailto|${this.#commandScheme}):`, 'i')
		});
	}

	/** Lets extensions change a file that is about to be written. */
	async #willSave(path: string): Promise<void> {
		this.#flushDocuments();
		await Promise.all(Object.values(this.#hosts).map((host) => host?.documents.has(keyOf(path)) && this.#request(host, { type: 'provide', feature: 'willSave', path, requestId: 0 }, 3000).catch(() => undefined)));
	}

	#declaredDefaults(): Record<string, unknown> {
		return Object.assign({}, ...this.#declaring().map((e) => this.#defaults(e.manifest)), ...this.#declaring().map((e) => this.#overrides(e.manifest))) as Record<string, unknown>;
	}

	/** Colors extensions declare, with their values per theme kind. */
	#colors(): HostState['colors'] {
		const out: NonNullable<HostState['colors']> = {};
		for (const ext of this.#enabled()) {
			const list = (ext.manifest.contributes as { colors?: { id?: string; defaults?: { dark?: string; light?: string } }[] } | undefined)?.colors;
			for (const c of Array.isArray(list) ? list : []) if (c?.id && c.defaults) out[c.id] = { dark: c.defaults.dark, light: c.defaults.light };
		}
		return $state.snapshot(out) as HostState['colors'];
	}

	/** Default values of every setting an extension declares. */
	#defaults(manifest: ExtensionManifest): Record<string, unknown> {
		const config = manifest.contributes?.configuration;
		const sections = (Array.isArray(config) ? config : config ? [config] : []) as { properties?: Record<string, { default?: unknown }> }[];
		const out: Record<string, unknown> = {};
		for (const section of sections) for (const [key, p] of Object.entries(section.properties ?? {})) if (p && 'default' in p) out[key] = p.default;
		return $state.snapshot(out) as Record<string, unknown>;
	}

	/** Defaults an extension changes for settings of others. Those for one language only (`[latex]`) are not used. */
	#overrides(manifest: ExtensionManifest): Record<string, unknown> {
		const value = manifest.contributes?.configurationDefaults;
		return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries($state.snapshot(value) as Record<string, unknown>).filter(([key]) => !key.startsWith('['))) : {};
	}

	#settings(): Record<string, unknown> {
		const value = this.app.settings.get('vscode.settings');
		return value && typeof value === 'object' && !Array.isArray(value) ? ($state.snapshot(value) as Record<string, unknown>) : {};
	}

	#languageId(path: string): string {
		return languageIdOf(path, contributedLanguages(this.#declaring().map((e) => e.manifest)));
	}

	// ---- trust ----------------------------------------------------------------------

	/** Folders that were asked about since the start. */
	#askedTrust = new Set<string>();

	/** Whether extensions with Node.js may see a file or folder: they can load code from beside it. */
	#trusts(path: string | undefined): boolean {
		// Nothing of a Live Share session runs on the computer of a guest, whatever the settings say.
		if (path && isLivePath(path)) return false;
		return !path || this.app.settings.get('vscode.askTrust') === false || isTrusted(path, this.app.settings.get('vscode.trustedFolders'));
	}

	/** The folder that decides for a file: the open one it is in, or its own. */
	#trustFolder(path: string): string {
		const root = this.app.project.root;
		return root && isTrusted(path, [root]) ? root : dirname(path);
	}

	/** Asks once per folder, without holding anything up. */
	#askTrust(folder: string, extension: string): void {
		const key = keyOf(folder);
		if (this.#askedTrust.has(key) || isLivePath(folder)) return;
		this.#askedTrust.add(key);
		this.app.notifications.notify({
			severity: 'warning',
			title: `Do you trust "${basename(folder) || folder}"?`,
			message: `${extension} can run code that is in this folder. Until you trust it, extensions that need Node.js do not work here. Do not trust a folder from someone you do not know.`,
			timeout: 0,
			actions: [{ label: 'Trust This Folder', run: () => this.trust(folder) }]
		});
	}

	/** Lets extensions work with a folder, and starts those that waited for it. */
	trust(folder: string): void {
		const list = this.app.settings.get('vscode.trustedFolders');
		this.app.settings.set('vscode.trustedFolders', [...(Array.isArray(list) ? list : []), folder]);
	}

	#trustChanged() {
		this.#retryCustom((problem) => !!problem.trust && this.#trusts(problem.trust));
		// Those that were running saw another folder; a new host starts in this one.
		if (this.#hosts.node && !this.#trusts(this.app.project.root)) this.#dropHost('node');
		for (const document of this.app.documents.all()) for (const host of Object.values(this.#hosts)) if (host) this.#syncDocument(host, document);
		this.#activateAtStart();
		void this.#activateForWorkspace();
		this.#onActiveEditor();
	}

	/** Whether the extension would run in Node.js, where it can do anything. */
	#inNode(manifest: ExtensionManifest): boolean {
		return !!manifest.main && nodeAvailable();
	}

	// ---- activation -----------------------------------------------------------------

	#activateAtStart() {
		for (const ext of this.#enabled()) {
			const events = ext.manifest.activationEvents ?? [];
			if (!this.#activations.has(ext.id) && events.some((e) => e === '*' || e === 'onStartupFinished')) void this.activate(ext.id).catch(() => undefined);
		}
	}

	/** Extensions waiting for a language: their `onLanguage` events and the languages they add. */
	#activateForLanguage(languageId: string, path: string) {
		const trusted = this.#trusts(path);
		for (const ext of this.#enabled()) {
			if (this.#activations.has(ext.id) && (trusted || !this.#inNode(ext.manifest))) continue;
			const events = ext.manifest.activationEvents ?? [];
			const languages = ((ext.manifest.contributes as { languages?: { id?: string }[] } | undefined)?.languages ?? []).map((l) => l?.id);
			if (events.includes(`onLanguage:${languageId}`) || events.includes('onLanguage') || languages.includes(languageId)) {
				if (!trusted && this.#inNode(ext.manifest)) this.#askTrust(this.#trustFolder(path), `"${ext.manifest.displayName ?? ext.manifest.name}"`);
				else void this.activate(ext.id).catch(() => undefined);
			}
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
			return await this.#runOf(id, command, args);
		} catch (error) {
			this.app.notifications.error(`${name}: ${command} failed`, nativeErrorMessage(error));
		}
	}

	/** Runs a command of one extension, which starts for it. */
	async #runOf(id: string, command: string, args: unknown[]): Promise<unknown> {
		await this.activate(id);
		const host = this.#hostOf(id);
		if (!host) throw new Error('It is not running');
		this.#flushDocuments();
		this.#sendEditor(this.app.editorArea.activeDocument?.resource);
		return this.#request(host, { type: 'command', command, args: plainArguments(args ?? []), requestId: 0 }, 0);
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
		// Extensions it builds on start first; a missing one is its own problem.
		for (const other of ext.manifest.extensionDependencies ?? []) {
			const needed = this.installed.find((e) => e.id === other.toLowerCase());
			if (needed && needed.id !== id && this.isEnabled(needed.id) && this.runnable(needed.manifest) && !this.#activations.has(needed.id)) await this.activate(needed.id).catch(() => undefined);
		}
		try {
			let kind: HostKind | undefined = ext.manifest.main && nodeAvailable() ? 'node' : ext.manifest.browser ? 'web' : undefined;
			const root = this.app.project.root;
			if (kind === 'node' && root && !this.#trusts(root)) {
				this.#askTrust(root, `"${name}"`);
				throw new Error('This folder is not trusted, and the extension can run code from it');
			}
			if (kind === 'node' && !(await this.#node(t(`"${name}" needs Node.js.`)))) kind = ext.manifest.browser ? 'web' : undefined;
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
			this.#retryCustom((problem, model) => problem.until === 'running' && this.#customOwner(model.viewType)?.id === id);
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
		host = { connection, pending: new Map(), loaded: new Set(), documents: new Map(), triggers: [], latest: new Map(), refresh: new Set(), link: undefined as never, provider: toDisposable(() => undefined) };
		const started = host;
		host.link = {
			kind,
			send: (name, ...args) => connection.post({ type: 'ui', name, args: plainArguments(args) }),
			ask: <T>(name: string, ...args: unknown[]) => this.#request(started, { type: 'askUi', name, args: plainArguments(args), requestId: 0 }, 30_000) as Promise<T>
		};
		host.provider = registerLanguageFeatures(this.#provider(host));
		this.#hosts[kind] = host;
		const webviewBase = isTauri() ? (await import('#lib/core/platform/backend.ts')).convertFileSrc('', 'preview') : undefined;
		const state: HostState = { workspaceFolder: this.app.project.root, settings: this.#settings(), colorScheme: this.app.theme.current.kind, storageRoot: connection.storageRoot, webviewBase, commandScheme: this.#commandScheme, colors: this.#colors(), repositories: this.#repositories() };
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
		this.views.dropHost(kind);
		this.#stopCustom(kind);
		for (const [id, popup] of this.#progressPopups) if ([...host.loaded].some((x) => id.startsWith(`${x}.`))) popup.done();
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
		this.#retryCustom((problem) => problem.until === 'running');
	}

	#broadcast(message: ToHost) {
		for (const host of Object.values(this.#hosts)) host?.connection.post(message);
	}

	#request(host: Host, message: Extract<ToHost, { requestId: number }>, timeout = REQUEST_TIMEOUT): Promise<unknown> {
		const requestId = this.#nextRequest++;
		if (message.type === 'provide' && REPLACED.has(message.feature)) {
			// Typing on makes the last question pointless: say so, servers can stop working on it.
			const key = `${message.feature}:${message.path ?? ''}`;
			const before = host.latest.get(key);
			if (before !== undefined && host.pending.has(before)) host.connection.post({ type: 'cancel', requestId: before });
			host.latest.set(key, requestId);
		}
		return new Promise((resolve, reject) => {
			const timer = timeout
				? setTimeout(() => {
						host.connection.post({ type: 'cancel', requestId });
						host.pending.get(requestId)?.reject(new Error('The extension did not answer in time'));
					}, timeout)
				: undefined;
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
		if (host.link.kind === 'node' && !this.#trusts(text.path)) return false;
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
		this.#activateForLanguage(this.#languageId(document.resource!), document.resource!);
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
			this.#mirrorText(document, text.model);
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
		const text = this.#textDocument(document);
		if (text) this.#mirrorText(document, text.model, true);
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
			this.#activateForLanguage(this.#languageId(text.path), text.path);
		}
		// As in VS Code: an extension's editor is no text editor.
		this.#sendEditor(document?.typeId === CUSTOM_EDITOR ? undefined : text?.path);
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
		const ask = async <T>(feature: Feature, path: string | undefined, position?: [number, number], argument?: unknown, timeout?: number): Promise<T | null> => {
			if (!host.loaded.size) return null;
			if (path) {
				const document = this.#documentOf(path);
				if (!document || !this.#syncDocument(host, document)) return null;
			}
			this.#flushDocuments();
			try {
				return (await this.#request(host, { type: 'provide', feature, path, position, argument, requestId: 0 }, timeout)) as T | null;
			} catch {
				return null;
			}
		};
		const runStored = (command: number) => void this.#request(host, { type: 'provide', feature: 'runStored', argument: command, requestId: 0 }, 0).catch((error: unknown) => this.app.reportError(error, 'The command failed'));
		const kind = host.connection.kind;
		return {
			id: `vscode-${kind}`,
			handles: (path) => this.#hosts[kind] === host && [...host.loaded].some((id) => this.statusOf(id).state === 'active') && !!this.#documentOf(path),
			renderMarkdown: (markdown) => this.#renderMarkdown(markdown),
			followLink: (href) => this.#followCommand(href),
			onDidChange: (listener) => {
				host.refresh.add(listener);
				return () => host.refresh.delete(listener);
			},
			codeActions: async (path, range, only) => ((await ask<CodeActionData[]>('codeActions', path, undefined, { range, only })) ?? []).map((a) => ({ ...a, run: () => this.#request(host, { type: 'provide', feature: 'applyCodeAction', argument: a.index, requestId: 0 }, 60_000).catch((error: unknown) => this.app.reportError(error, `${a.title} failed`)) })),
			lenses: async (path) => (await ask<CodeLensData[]>('codeLenses', path))?.map((l) => ({ ...l, run: l.command === undefined ? undefined : () => runStored(l.command!) })) ?? null,
			hints: (path, range) => ask<InlayHintData[]>('inlayHints', path, undefined, range),
			links: async (path) => (await ask<DocumentLinkData[]>('documentLinks', path))?.map((l) => ({ ...l, open: () => void this.#request(host, { type: 'provide', feature: 'openDocumentLink', argument: l.index, requestId: 0 }).catch((error: unknown) => this.app.reportError(error, 'The link could not be opened')) })) ?? null,
			folds: (path) => ask<[number, number][]>('foldingRanges', path),
			enclosing: (path, range) => ask<RangeData[]>('selectionRanges', path, undefined, range),
			colors: async (path) => {
				const part = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255);
				return (
					(await ask<ColorData[]>('colors', path))?.map(({ range, color: [r, g, b, a], index }) => ({
						range,
						css: `rgb(${part(r)} ${part(g)} ${part(b)} / ${a})`,
						hex: `#${[r, g, b].map((n) => part(n).toString(16).padStart(2, '0')).join('')}`,
						change: (hex: string) => ask<EditData[]>('colorEdits', path, undefined, { index, color: [...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), a] })
					})) ?? null
				);
			},
			highlights: async (path, position) => (await ask<{ range: RangeData }[]>('documentHighlights', path, position))?.map((h) => h.range) ?? null,
			tokens: (path) => ask<SemanticTokensData>('semanticTokens', path),
			definition: async (path, position, which) => (await ask<LocationData[]>(which, path, position)) ?? [],
			references: async (path, position) => (await ask<LocationData[]>('references', path, position, true)) ?? [],
			hover: async (path, position) => {
				const hover = await ask<HoverData>('hover', path, position, undefined, HOVER_TIMEOUT);
				return hover ? { markdown: hover.contents, range: hover.range } : null;
			},
			completion: async (path, position, trigger) => {
				const result = await ask<{ items: CompletionData[]; incomplete: boolean }>('completion', path, position, { triggerCharacter: trigger });
				if (!result) return null;
				const items: CodeCompletion[] = result.items.map((item) => ({
					...item,
					after: item.command === undefined ? undefined : () => runStored(item.command!),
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
				decorations.set(
					message.path,
					message.key,
					message.ranges.map((r): CodeRange | DecoratedRange => (Array.isArray(r) ? r : { range: r.range, style: r.style, hover: r.hover ? () => this.#renderMarkdown(r.hover!) : undefined }))
				);
				return;
			case 'refresh':
				for (const listener of host.refresh) listener();
				return;
			case 'completionTriggers':
				host.triggers = message.characters;
				return;
			case 'call': {
				let value: unknown;
				let error: string | undefined;
				try {
					value = this.views.handle(host.link, message.method, message.args) ? undefined : await this.#handle(message.method, message.args, kind);
				} catch (e) {
					error = nativeErrorMessage(e);
				}
				if (message.requestId) host.connection.post({ type: 'result', requestId: message.requestId, value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)), error });
				else if (error) this.app.log.warn(`Extension host call ${message.method} failed: ${error}`);
			}
		}
	}

	/** What the `vscode` API asks of the app. */
	async #handle(method: string, args: unknown[], kind: HostKind): Promise<unknown> {
		const app = this.app;
		const str = (i: number) => String(args[i] ?? '');
		switch (method) {
			case 'message': {
				const [level, text, items, modal] = args as ['info' | 'warning' | 'error', string, string[], { detail?: string } | undefined];
				if (modal) {
					const picked = await app.dialogs.confirm({ title: text, message: modal.detail, buttons: [...items.map((label, i) => ({ id: String(i), label, kind: i ? undefined : ('primary' as const) })), { id: 'cancel', label: items.length ? 'Cancel' : 'Close' }], cancelId: 'cancel' });
					return picked === 'cancel' ? undefined : Number(picked);
				}
				if (items.length) {
					// Stays in the notifications until it is answered or dismissed, without taking the keyboard.
					return new Promise<number | undefined>((resolve) => {
						const note = app.notifications.notify({
							severity: level,
							title: text,
							timeout: 20_000,
							actions: items.map((label, i) => ({
								label,
								primary: i === 0,
								run: () => {
									resolve(i);
									note.close();
								}
							})),
							onClose: () => resolve(undefined)
						});
					});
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
			case 'quickPickMany': {
				const [items, placeholder] = args as [{ label: string; description?: string; picked?: boolean }[], string | undefined];
				const chosen = new Set(items.flatMap((item, i) => (item.picked ? [i] : [])));
				for (;;) {
					const picked = await app.quickInput.show({
						placeholder: placeholder ?? 'Choose one or more',
						keepOrder: true,
						items: [{ id: 'done', label: `OK (${chosen.size} chosen)`, description: undefined as string | undefined }, ...items.map((item, i) => ({ id: String(i), label: `${chosen.has(i) ? '✓ ' : '    '}${item.label.replace(/\$\([^)]+\)\s*/g, '')}`, description: item.description }))]
					});
					if (!picked) return undefined;
					if (picked.id === 'done') return [...chosen].sort((a, b) => a - b);
					if (!chosen.delete(Number(picked.id))) chosen.add(Number(picked.id));
				}
			}
			case 'inputBox': {
				const o = (args[0] ?? {}) as { problem?: string; prompt?: string; value?: string; placeHolder?: string; password?: boolean; title?: string };
				return app.dialogs.prompt({ title: o.title ?? o.prompt ?? 'Input', message: [o.title ? o.prompt : undefined, o.problem].filter(Boolean).join('\n') || undefined, placeholder: o.placeHolder, value: o.value, password: o.password });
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
					const { icon, text } = splitLabel(item.text);
					if (text || icon) this.#statusItems.set(item.id, app.statusBar.register({ id: `vscode.${item.id}`, alignment: item.left ? 'left' : 'right', priority: item.priority, icon, text: () => text, tooltip: item.tooltip ? () => item.tooltip! : undefined, run: item.command ? () => this.#runAny(item.command!, item.args ?? []) : undefined }));
				}
				return undefined;
			}
			case 'progress': {
				const [id, state] = args as [string, { title: string; message?: string; fraction?: number; popup: boolean; cancellable: boolean } | null];
				if (state?.popup || this.#progressPopups.has(id)) {
					if (!state) this.#progressPopups.get(id)?.done();
					else (this.#progressPopups.get(id) ?? this.#openProgress(id, kind, state)).report({ fraction: state.fraction, message: state.message });
					return undefined;
				}
				const text = state ? `${state.title} ${state.message ?? ''}`.trim() : '';
				this.#progress.get(id)?.dispose();
				this.#progress.delete(id);
				if (text) this.#progress.set(id, app.statusBar.register({ id: `vscode.progress.${id}`, alignment: 'left', priority: 500, text: () => text.replace(/\$\([^)]+\)\s*/g, '') }));
				return undefined;
			}
			case 'executeCommand': {
				const [command, commandArgs] = args as [string, unknown[]];
				if (command === 'editor.action.insertSnippet') {
					const view = codeView(app.editorArea.activeViewId);
					const body = (commandArgs?.[0] as { snippet?: string } | undefined)?.snippet;
					if (view && body) insertSnippet(view, body, app.editorArea.activeDocument?.resource);
					return undefined;
				}
				if (command === 'vscode.open' || command === 'vscode.openWith') {
					await this.#openFor(commandArgs?.[0], commandArgs?.[command === 'vscode.open' ? 1 : 2], command === 'vscode.openWith' ? String(commandArgs?.[1]) : undefined);
					return undefined;
				}
				const result = await this.#execute(command, commandArgs ?? [], kind);
				if (!result.found) app.log.info(`An extension ran "${command}", which CreaCore does not have`);
				return result.value;
			}
			case 'updateSetting': {
				const next = { ...this.#settings() };
				if (args[1] === undefined) delete next[str(0)];
				else next[str(0)] = args[1];
				app.settings.set('vscode.settings', next);
				return undefined;
			}
			case 'custom.state':
				this.#customState(str(0), args[1] as { dirty: boolean; undo: boolean; redo: boolean });
				return undefined;
			case 'setContext':
				this.when.set(str(0), args[1]);
				return undefined;
			case 'commandIds':
				return [...app.commands.all().map((c) => c.id), ...builtinCommandIds()];
			case 'languageOf':
				return this.#languageId(str(0));
			case 'git.log': {
				const root = this.#repository(str(0));
				const limit = Math.min(1000, Math.max(1, Number(args[2]) || 32));
				return args[1] ? git.fileLog(root, relativeTo(root, str(1)), limit) : git.log(root, limit);
			}
			case 'git.show': {
				const root = this.#repository(str(0));
				const hash = str(1) === 'HEAD' ? (await git.log(root, 1))[0]?.hash : str(1);
				if (!hash) throw new Error('There are no commits yet');
				return git.show(root, hash, relativeTo(root, str(2)));
			}
			case 'openText': {
				const [title, text, languageId, address] = args as [string, string, string, string | null];
				// Text at an address is the extension's: to read only, and open once.
				const open = address ? app.documents.findBySingletonKey(`vscode.address:${address}`) : undefined;
				if (open?.model instanceof TextFileModel && open.model.text !== text) {
					// It can have more to say than the last time.
					open.model.text = text;
					open.dirty = false;
				}
				const model = new TextFileModel(text, true, !!address);
				app.editorArea.open({ ...fileDocument(app, undefined, model, titleOf(title, languageId), false, TEXT_FILE_TYPE), ...(address ? { singletonKey: `vscode.address:${address}` } : {}) });
				return undefined;
			}
			case 'openDiff': {
				const { title, path, left, right } = args[0] as { title: string; path: string; left: string; right: string };
				const { createTwoFilesPatch } = await import('diff');
				app.editorArea.open({ typeId: DIFF_EDITOR, title, singletonKey: `${DIFF_EDITOR}:${title}:${path}`, model: { path, text: createTwoFilesPatch('a', 'b', left.replace(/\r\n/g, '\n'), right.replace(/\r\n/g, '\n'), '', '', { context: 5 }) } });
				return undefined;
			}
			case 'insertSnippet': {
				const view = this.#viewOf(str(0));
				if (!view || view.state.readOnly) return false;
				const doc = view.state.doc;
				const at = (l: number, c: number) => (l >= doc.lines ? doc.length : Math.min(doc.line(l + 1).from + c, doc.line(l + 1).to));
				const [fromLine, fromChar, toLine, toChar] = args[2] as RangeData;
				const [from, to] = [at(fromLine, fromChar), at(toLine, toChar)];
				view.dispatch({ selection: { anchor: from, head: to } });
				insertSnippet(view, str(1), str(0));
				view.focus();
				return true;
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
				const text = open?.model instanceof TextFileModel && open.model.loaded ? open.model.text : await readText(path);
				return { path, languageId: this.#languageId(path), version: 1, text: text.replace(/\r\n/g, '\n'), dirty: !!open?.dirty, eol: text.includes('\r\n') ? 'crlf' : 'lf' } satisfies DocumentData;
			}
			case 'applyEdits': {
				const edits = (args[0] ?? []) as EditData[];
				for (const { document, model } of this.#customDocuments()) if (model.kind === 'text' && model.loaded && document.resource && edits.some((e) => samePath(e.path, document.resource!))) model.remember();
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
				return [...new Set(['plaintext', 'typescript', 'typescriptreact', 'javascript', 'javascriptreact', 'json', 'jsonc', 'html', 'css', 'scss', 'less', 'markdown', 'python', 'rust', 'go', 'java', 'c', 'cpp', 'csharp', 'php', 'ruby', 'shellscript', 'yaml', 'xml', 'sql', 'svelte', 'vue', ...contributedLanguages(this.#declaring().map((e) => e.manifest)).map((l) => l.id)])];
			case 'fs.readFile':
				return Array.from(new Uint8Array(await readBytes(str(0))));
			case 'fs.writeFile':
				await writeBytes(str(0), new Uint8Array(args[1] as number[]));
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

	/** A progress notification that lives until its extension says it is done. */
	#openProgress(id: string, kind: HostKind, state: { title: string; cancellable: boolean }) {
		let done!: () => void;
		let report: (p: { fraction?: number; message?: string }) => void = () => undefined;
		const finished = new Promise<void>((resolve) => (done = resolve));
		void this.app.notifications
			.withProgress({ title: state.title || 'Working', cancellable: state.cancellable }, (progress) => {
				report = (p) => progress.report(p);
				return finished;
			})
			.catch(() => this.#hosts[kind]?.link.send('progress.cancel', id))
			.finally(() => this.#progressPopups.delete(id));
		const popup = { done, report: (p: { fraction?: number; message?: string }) => report(p) };
		this.#progressPopups.set(id, popup);
		return popup;
	}

	/** `vscode.open`: a web address, or a file, beside the active editor when asked. */
	async #openFor(target: unknown, options: unknown, editor?: string): Promise<void> {
		const { scheme, fsPath, external } = (target ?? {}) as { scheme?: string; fsPath?: string; external?: string };
		if (scheme && scheme !== 'file') {
			if (external && /^(https?|mailto):/i.test(external)) await openExternalUrl(external);
			return;
		}
		const path = typeof target === 'string' ? target : fsPath;
		if (!path) return;
		const area = this.app.editorArea;
		const { viewColumn, preserveFocus } = (typeof options === 'object' && options ? options : { viewColumn: options }) as { viewColumn?: number; preserveFocus?: boolean };
		const before = area.activeViewId;
		const known = new Set(area.viewIds);
		const chosen = editor && this.app.editors.get(`${CUSTOM_CHOICE}${editor}`)?.typeId;
		if (!(await openFile(this.app, path, editor === 'default' ? TEXT_FILE_TYPE : chosen || undefined))) return;
		const view = area.activeViewId;
		// Next to what was open, once: a tab the user moved stays where it is.
		if (view && before && !known.has(view) && (viewColumn === -2 || Number(viewColumn) > 1)) {
			const panel = area.api.getPanel(view);
			const other = area.api.groups.find((g) => g !== area.api.getPanel(before)?.group);
			if (panel && other) panel.api.moveTo({ group: other });
			else area.moveToNewGroup(view);
		}
		if (preserveFocus && before && before !== view) area.activate(before);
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
			if (await pickNode(this.app, t(`"${installed.manifest.displayName ?? installed.manifest.name}" needs Node.js.`))) this.#nodeLookup = undefined;
		}
		const missing = [...new Set([...(installed.manifest.extensionDependencies ?? []), ...(installed.manifest.extensionPack ?? [])])].filter((id) => !id.startsWith('vscode.') && !this.installed.some((e) => e.id === id.toLowerCase()));
		if (missing.length) {
			const note = this.app.notifications.notify({
				title: `${installed.manifest.displayName ?? installed.manifest.name} works with ${missing.length} other extension${missing.length === 1 ? '' : 's'}`,
				message: missing.join(', '),
				timeout: 0,
				actions: [
					{
						label: 'Install',
						primary: true,
						run: async () => {
							note.close();
							for (const id of missing) {
								const [namespace, ...name] = id.split('.');
								await this.install(namespace!, name.join('.')).catch((error: unknown) => this.app.reportError(error, `${id} could not be installed`));
							}
						}
					},
					{ label: 'Not Now', run: () => note.close() }
				]
			});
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

/** A path in a repository as Git writes it. */
function relativeTo(root: string, path: string): string {
	const [r, p] = [root.replace(/\\/g, '/').replace(/\/+$/, ''), path.replace(/\\/g, '/')];
	return keyOf(p).startsWith(`${keyOf(r)}/`) ? p.slice(r.length + 1) : p;
}

/** A file name that gives text without one its colors. The text of a compiled class is Java. */
const titleOf = (title: string, languageId: string) => (languageId === 'java' ? title.replace(/\.class$/i, '.java') : /\.[^.\\/]+$/.test(title) ? title : `${title}${EXTENSION_OF[languageId] ?? ''}`);

function offsets(doc: Text, [fromLine, fromChar, toLine, toChar]: CodeRange): [number, number] {
	const at = (l: number, c: number) => (l >= doc.lines ? doc.length : Math.min(doc.line(l + 1).from + c, doc.line(l + 1).to));
	return [at(fromLine, fromChar), at(toLine, toChar)];
}

const plainArguments = (args: unknown[]): unknown[] => JSON.parse(JSON.stringify(args.map((a) => a ?? null))) as unknown[];

/** Features where a new question makes the one before it pointless. */
const REPLACED = new Set<Feature>(['completion', 'hover', 'signatureHelp', 'documentHighlights', 'codeLenses', 'inlayHints', 'documentLinks', 'semanticTokens', 'foldingRanges', 'colors', 'selectionRanges']);

/** File endings for text an extension opens without a name, so it is colored. */
const EXTENSION_OF: Record<string, string> = { json: '.json', jsonc: '.json', markdown: '.md', typescript: '.ts', javascript: '.js', html: '.html', css: '.css', python: '.py', rust: '.rs', java: '.java', xml: '.xml', yaml: '.yaml', sql: '.sql', shellscript: '.sh', svelte: '.svelte', diff: '.diff', csharp: '.cs', cpp: '.cpp', c: '.c', go: '.go', php: '.php', toml: '.toml', plaintext: '.txt' };

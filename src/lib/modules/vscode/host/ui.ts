/**
 * The parts of the `vscode` API that draw something: tree views, webviews,
 * terminals, and pick lists and input boxes an extension builds itself. The
 * extension's objects stay here; the app gets plain descriptions of them and
 * answers with events (`receive`) and questions (`answer`).
 */
import { packBytes, unpackBytes } from './binary';
import { createCustomEditors } from './custom-editors';
import type { TreeItemData, WebviewData } from './protocol';
import { CancellationTokenSource, Disposable, Emitter, ThemeIcon, TreeItem, Uri } from './types';

export interface UiBridge {
	call<T = unknown>(method: string, ...args: unknown[]): Promise<T>;
	notify(method: string, ...args: unknown[]): void;
	markdownOf(value: unknown): string | undefined;
	pathOf(uri: unknown): string;
	runCommand(command: string, args: unknown[]): Promise<unknown>;
	log(extension: string, message: string): void;
	/** Address the app serves webview files from, ending in "/"; empty when it cannot. */
	webviewBase(): string;
	workspaceFolder(): string | undefined;
	/** The document the app mirrors here for a path. */
	textDocument(path: string): unknown;
	/** A new place for a backup of an extension's document. */
	backupPlace(extension: string): Promise<string | undefined>;
	/** Whether this host may open terminals (the web host is a sandbox and may not). */
	terminals: boolean;
}

interface CommandLike {
	command?: string;
	title?: string;
	arguments?: unknown[];
}

interface TreeProvider {
	getChildren(element?: unknown): unknown;
	getTreeItem(element: unknown): unknown;
	getParent?(element: unknown): unknown;
	onDidChangeTreeData?: (listener: (e: unknown) => void) => { dispose(): unknown };
}

interface TreeRecord {
	extension: string;
	provider: TreeProvider;
	subscription?: { dispose(): unknown };
	elements: Map<string, { element: unknown; item?: TreeItem; children: string[] }>;
	handles: Map<unknown, string>;
	events: { selection: Emitter<unknown>; visible: Emitter<unknown>; expand: Emitter<unknown>; collapse: Emitter<unknown>; checkbox: Emitter<unknown> };
	selection: unknown[];
	visible: boolean;
}

const slashes = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
const comparable = (p: string) => (/^[a-z]:/i.test(p) ? slashes(p).toLowerCase() : slashes(p));

/** The part of `path` below `folder`, or undefined when it is not inside it. */
export function below(folder: string, path: string): string | undefined {
	const inside = comparable(path).startsWith(`${comparable(folder)}/`);
	return inside ? slashes(path).slice(slashes(folder).length + 1) : undefined;
}

export function createUi(b: UiBridge) {
	let count = 0;

	// ---- tree views -----------------------------------------------------------------------

	const trees = new Map<string, TreeRecord>();

	function registerTree(extension: string, view: string, provider: TreeProvider): Disposable {
		trees.get(view)?.subscription?.dispose();
		const record: TreeRecord = {
			extension,
			provider,
			elements: new Map(),
			handles: new Map(),
			events: { selection: new Emitter(), visible: new Emitter(), expand: new Emitter(), collapse: new Emitter(), checkbox: new Emitter() },
			selection: [],
			visible: false
		};
		record.subscription = provider?.onDidChangeTreeData?.((element) => {
			// Several elements, one, or nothing (everything).
			const list = (Array.isArray(element) ? element : [element]).map((e) => (e === undefined || e === null ? undefined : record.handles.get(e)));
			for (const handle of list.includes(undefined) ? [undefined] : list) b.notify('tree.changed', view, handle);
		});
		trees.set(view, record);
		b.notify('tree.changed', view, undefined);
		return new Disposable(() => {
			record.subscription?.dispose();
			if (trees.get(view) === record) trees.delete(view);
			b.notify('tree.changed', view, undefined);
		});
	}

	function iconOf(icon: unknown): TreeItemData['icon'] {
		if (!icon) return undefined;
		if (icon instanceof ThemeIcon || (typeof icon === 'object' && typeof (icon as { id?: unknown }).id === 'string')) return { codicon: (icon as { id: string }).id };
		const themed = icon as { light?: unknown; dark?: unknown };
		if (themed.light && themed.dark && !(icon instanceof Uri)) return { light: b.pathOf(themed.light), dark: b.pathOf(themed.dark) };
		const path = b.pathOf(icon);
		return path ? { light: path, dark: path } : undefined;
	}

	/** Forgets the elements below a handle: they are asked for again. */
	function forget(record: TreeRecord, handle: string) {
		const entry = record.elements.get(handle);
		if (!entry) return;
		for (const child of entry.children) {
			forget(record, child);
			const old = record.elements.get(child);
			if (old && record.handles.get(old.element) === child) record.handles.delete(old.element);
			record.elements.delete(child);
		}
		entry.children = [];
	}

	async function treeChildren(view: string, handle?: string): Promise<TreeItemData[] | null> {
		const record = trees.get(view);
		if (!record) return null;
		const parent = handle ? record.elements.get(handle) : undefined;
		if (handle && !parent) return [];
		const children = ((await record.provider.getChildren(parent?.element)) ?? []) as unknown[];
		if (handle) forget(record, handle);
		else {
			record.elements.clear();
			record.handles.clear();
		}
		const seen = new Set<string>();
		const out: TreeItemData[] = [];
		for (const element of children) {
			if (element === undefined || element === null) continue;
			let item: TreeItem;
			try {
				item = ((await record.provider.getTreeItem(element)) ?? element) as TreeItem;
			} catch (error) {
				b.log(record.extension, `getTreeItem failed: ${String(error)}`);
				continue;
			}
			const label = typeof item.label === 'string' ? item.label : (item.label as { label?: string } | undefined)?.label;
			const resource = item.resourceUri ? b.pathOf(item.resourceUri) : undefined;
			const text = label ?? resource?.split(/[\\/]/).pop() ?? '';
			let key = `${handle ?? ''}/${item.id ?? text}`;
			for (let n = 1; seen.has(key); n++) key = `${handle ?? ''}/${item.id ?? text}~${n}`;
			seen.add(key);
			record.elements.set(key, { element, item, children: [] });
			record.handles.set(element, key);
			const checked = item.checkboxState && typeof item.checkboxState === 'object' ? (item.checkboxState as { state?: number }).state : (item.checkboxState as number | undefined);
			out.push({
				handle: key,
				label: text,
				description: item.description === true ? resource : typeof item.description === 'string' ? item.description : undefined,
				tooltip: b.markdownOf(item.tooltip),
				icon: iconOf(item.iconPath),
				resource,
				state: Number(item.collapsibleState) || 0,
				context: item.contextValue,
				runs: !!(item.command as CommandLike | undefined)?.command || undefined,
				checked: checked === undefined ? undefined : checked === 1
			});
		}
		if (parent) parent.children = out.map((o) => o.handle);
		return out;
	}

	function createTreeView(extension: string, view: string, options: { treeDataProvider: TreeProvider; canSelectMany?: boolean }) {
		const registration = registerTree(extension, view, options.treeDataProvider);
		const record = trees.get(view)!;
		const state: Record<string, unknown> = { title: undefined, message: undefined, description: undefined, badge: undefined };
		const push = () => b.notify('tree.state', view, { title: state.title, message: typeof state.message === 'string' ? state.message : b.markdownOf(state.message), description: state.description, badge: (state.badge as { value?: number } | undefined)?.value });
		return new Proxy(
			{
				onDidChangeSelection: record.events.selection.event,
				onDidChangeVisibility: record.events.visible.event,
				onDidExpandElement: record.events.expand.event,
				onDidCollapseElement: record.events.collapse.event,
				onDidChangeCheckboxState: record.events.checkbox.event,
				onDidChangeActiveItem: new Emitter().event,
				activeItem: undefined,
				get selection() {
					return record.selection;
				},
				get visible() {
					return record.visible;
				},
				reveal: async (element: unknown, how: { select?: boolean; focus?: boolean; expand?: boolean | number } = {}) => {
					// The app only knows elements it has asked for: load the way down to this one.
					const chain: unknown[] = [];
					let at: unknown = element;
					while (at !== undefined && at !== null && !record.handles.has(at) && record.provider.getParent && chain.length < 50) {
						chain.unshift(at);
						at = await record.provider.getParent(at);
					}
					const start = at === undefined || at === null ? undefined : record.handles.get(at);
					b.notify('tree.reveal', view, start, { select: how.select !== false, focus: !!how.focus, expand: !!how.expand && !chain.length });
				},
				dispose: () => registration.dispose()
			} as Record<string, unknown>,
			{
				get: (t, p) => (typeof p === 'string' && p in state ? state[p] : Reflect.get(t, p)),
				set: (t, p, v) => {
					if (typeof p === 'string' && p in state) {
						state[p] = v;
						push();
					} else Reflect.set(t, p, v);
					return true;
				}
			}
		);
	}

	// ---- webviews ----------------------------------------------------------------------------

	interface WebviewRecord {
		message: Emitter<unknown>;
		disposed: Emitter<void>;
		state: Emitter<unknown>;
		owner: Record<string, unknown>;
		visible: boolean;
		active: boolean;
		gone: boolean;
	}
	const webviews = new Map<string, WebviewRecord>();
	const viewProviders = new Map<string, { extension: string; folder: string; provider: { resolveWebviewView(view: unknown, context: unknown, token: unknown): unknown } }>();

	function createWebview(id: string, folder: string, initial: WebviewData['options']) {
		const message = new Emitter<unknown>();
		let html = '';
		let options = { ...initial };
		/** Folders the page may read: its extension's, and the ones it asks for. */
		const roots = () => {
			const asked = options.localResourceRoots;
			const list = (Array.isArray(asked) ? asked.map((r) => b.pathOf(r)) : [b.workspaceFolder()]).filter((r): r is string => !!r && comparable(r) !== comparable(folder));
			return [folder, ...list];
		};
		const push = () => b.notify('webview.update', id, { html, scripts: !!options.enableScripts, roots: roots() });
		const webview = {
			get html() {
				return html;
			},
			set html(value: string) {
				html = String(value ?? '');
				push();
			},
			get options() {
				return options;
			},
			set options(value: WebviewData['options']) {
				options = { ...value };
				if (html) push();
			},
			onDidReceiveMessage: message.event,
			postMessage: async (data: unknown) => {
				b.notify('webview.post', id, packBytes(data));
				return true;
			},
			asWebviewUri(uri: unknown) {
				const path = b.pathOf(uri);
				const base = b.webviewBase();
				if (!base) return uri;
				const list = roots();
				for (const [i, root] of list.entries()) {
					const rest = below(root, path);
					if (rest !== undefined) return Uri.parse(`${base}${id}${i ? `-${i}` : ''}/${rest.split('/').map(encodeURIComponent).join('/')}`);
				}
				return uri;
			},
			get cspSource() {
				const base = b.webviewBase();
				return base.startsWith('http') ? base.replace(/\/$/, '') : base ? `${base.split(':')[0]}:` : "'self'";
			}
		};
		return { webview, message };
	}

	function track(id: string, message: Emitter<unknown>, owner: Record<string, unknown>): WebviewRecord {
		const record: WebviewRecord = { message, disposed: new Emitter(), state: new Emitter(), owner, visible: true, active: true, gone: false };
		webviews.set(id, record);
		return record;
	}

	function createWebviewPanel(folder: string, viewType: string, title: string, show: unknown, options: WebviewData['options'] = {}) {
		const id = `webview-${crypto.randomUUID()}`;
		const panel = panelOf(id, folder, viewType, title, options);
		const focus = !(show && typeof show === 'object' && (show as { preserveFocus?: boolean }).preserveFocus);
		b.notify('webview.open', { id, viewType, title, focus });
		return panel;
	}

	/** The object an extension has for a tab. */
	function panelOf(id: string, folder: string, viewType: string, title: string, options: WebviewData['options'] = {}) {
		const { webview, message } = createWebview(id, folder, options);
		let name = title;
		const record: WebviewRecord = track(id, message, {});
		const panel = {
			viewType,
			webview,
			options,
			viewColumn: 1,
			iconPath: undefined as unknown,
			get title() {
				return name;
			},
			set title(value: string) {
				name = String(value);
				b.notify('webview.title', id, name);
			},
			get visible() {
				return record.visible;
			},
			get active() {
				return record.active;
			},
			onDidDispose: record.disposed.event,
			onDidChangeViewState: record.state.event,
			reveal: () => b.notify('webview.reveal', id),
			dispose() {
				if (record.gone) return;
				b.notify('webview.close', id);
				closeWebview(id);
			}
		};
		record.owner = { webviewPanel: panel };
		return panel;
	}

	function closeWebview(id: string) {
		const record = webviews.get(id);
		if (!record || record.gone) return;
		record.gone = true;
		webviews.delete(id);
		record.disposed.fire();
	}

	const custom = createCustomEditors({
		notify: b.notify,
		log: b.log,
		textDocument: b.textDocument,
		backupPlace: b.backupPlace,
		panel(id, folder, viewType, title, closed) {
			const panel = panelOf(id, folder, viewType, title);
			webviews.get(id)!.disposed.event(closed);
			return panel;
		}
	});

	/** The panel of a webview view was opened: its extension fills it. */
	async function resolveView(view: string, id: string): Promise<boolean> {
		const entry = viewProviders.get(view);
		if (!entry) return false;
		const { webview, message } = createWebview(id, entry.folder, {});
		const record = track(id, message, {});
		const state: Record<string, unknown> = { title: undefined, description: undefined, badge: undefined };
		const object = {
			viewType: view,
			webview,
			onDidDispose: record.disposed.event,
			onDidChangeVisibility: record.state.event,
			get visible() {
				return record.visible;
			},
			show: () => b.notify('view.show', view),
			get title() {
				return state.title;
			},
			set title(v: unknown) {
				state.title = v;
				b.notify('tree.state', view, { title: v });
			},
			description: undefined as unknown,
			badge: undefined as unknown
		};
		record.owner = object;
		await entry.provider.resolveWebviewView(object, { state: undefined }, new CancellationTokenSource().token);
		return true;
	}

	// ---- terminals ---------------------------------------------------------------------------

	const terminals = new Map<string, { terminal: Record<string, unknown>; input(data: string): void; resize(columns: number, rows: number, opened: boolean): void; exit(code: number | undefined, ended?: boolean): void }>();
	const terminalEvents = { open: new Emitter<unknown>(), close: new Emitter<unknown>(), active: new Emitter<unknown>() };
	let activeTerminal: unknown;

	/** A terminal without a shell: the extension writes what it shows and gets what is typed. */
	interface Pseudoterminal {
		onDidWrite?: (listener: (text: string) => void) => { dispose(): unknown };
		onDidClose?: (listener: (code: number | void) => void) => { dispose(): unknown };
		onDidChangeName?: (listener: (name: string) => void) => { dispose(): unknown };
		open(size: { columns: number; rows: number } | undefined): void;
		close(): void;
		handleInput?(data: string): void;
		setDimensions?(size: { columns: number; rows: number }): void;
	}

	/** `keep`: stays readable after it ended, as for tasks. */
	function createTerminal(extension: string, first?: unknown, shellPath?: string, keep = false) {
		const options = (first && typeof first === 'object' ? first : { name: first, shellPath }) as { name?: string; cwd?: unknown; shellPath?: string; pty?: Pseudoterminal; hideFromUser?: boolean };
		const { pty } = options;
		const id = `terminal.${++count}`;
		const name = String(options.name ?? 'Terminal');
		const usable = b.terminals;
		if (!usable) b.log(extension, 'This extension runs in the sandbox and cannot open terminals');
		else if (options.shellPath) b.log(extension, `The terminal "${name}" uses the default shell instead of ${options.shellPath}`);
		let exitStatus: { code: number | undefined; reason: number } | undefined;
		const terminal = {
			name,
			processId: Promise.resolve(undefined),
			creationOptions: options,
			shellIntegration: undefined,
			state: { isInteractedWith: false, shell: undefined },
			get exitStatus() {
				return exitStatus;
			},
			sendText: (text: string, execute = true) => (pty ? pty.handleInput?.(`${text}${execute ? '\r' : ''}`) : usable && b.notify('terminal.send', id, String(text), execute)),
			show: () => usable && b.notify('terminal.show', id),
			hide: () => undefined,
			dispose: () => {
				if (usable) b.notify('terminal.close', id);
				record.exit(undefined);
			}
		};
		const listeners: ({ dispose(): unknown } | undefined)[] = [];
		const guarded = (job: () => void) => {
			try {
				job();
			} catch (error) {
				b.log(extension, `The terminal "${name}" failed: ${String(error)}`);
			}
		};
		const record = {
			terminal,
			input: (data: string) => guarded(() => pty?.handleInput?.(data)),
			resize: (columns: number, rows: number, opened: boolean) => guarded(() => (opened ? pty?.open({ columns, rows }) : pty?.setDimensions?.({ columns, rows }))),
			/** `ended`: by the extension itself, which needs not be told. */
			exit(code: number | undefined, ended = false) {
				if (!terminals.delete(id)) return;
				if (pty && !ended) guarded(() => pty.close());
				for (const l of listeners) l?.dispose?.();
				exitStatus = { code, reason: code === undefined ? 4 : 2 };
				if (activeTerminal === terminal) activeTerminal = undefined;
				terminalEvents.close.fire(terminal);
			}
		};
		terminals.set(id, record);
		if (usable) b.notify('terminal.create', id, { name, cwd: options.cwd ? b.pathOf(options.cwd) : undefined, drawn: !!pty });
		if (usable && pty) {
			listeners.push(
				pty.onDidWrite?.((text) => b.notify('terminal.data', id, String(text))),
				pty.onDidChangeName?.((title) => b.notify('terminal.name', id, String(title))),
				pty.onDidClose?.((code) => {
					const exit = typeof code === 'number' ? code : undefined;
					// One that failed stays, so what it said can be read.
					b.notify('terminal.ended', id, exit, keep || !!exit);
					record.exit(exit, true);
				})
			);
		}
		activeTerminal = terminal;
		queueMicrotask(() => terminalEvents.open.fire(terminal));
		return terminal;
	}

	// ---- pick lists and input boxes built by the extension -------------------------------------

	const inputs = new Map<string, { event(name: string, value: unknown): void }>();

	function createInput(kind: 'pick' | 'box') {
		const id = `input.${++count}`;
		const events = { accept: new Emitter<void>(), hide: new Emitter<void>(), value: new Emitter<string>(), active: new Emitter<unknown>(), selection: new Emitter<unknown>(), button: new Emitter<unknown>(), itemButton: new Emitter<unknown>() };
		let visible = false;
		let scheduled = false;
		const state: Record<string, unknown> = { title: undefined, step: undefined, totalSteps: undefined, enabled: true, busy: false, ignoreFocusOut: false, value: '', placeholder: undefined, prompt: undefined, password: false, validationMessage: undefined, buttons: [], items: [], canSelectMany: false, matchOnDescription: false, matchOnDetail: false, activeItems: [], selectedItems: [], keepScrollPosition: false, valueSelection: undefined, sortByLabel: true };
		const push = () => {
			if (!visible || scheduled) return;
			scheduled = true;
			queueMicrotask(() => {
				scheduled = false;
				if (!visible) return;
				const step = state.step ? ` (${String(state.step)}/${String(state.totalSteps ?? state.step)})` : '';
				const problem = state.validationMessage;
				b.notify('input.show', id, {
					kind,
					title: `${String(state.title ?? '')}${step}`.trim() || undefined,
					value: state.value,
					placeholder: state.placeholder,
					prompt: state.prompt,
					password: state.password,
					error: typeof problem === 'string' ? problem || undefined : (problem as { message?: string } | undefined)?.message,
					busy: state.busy,
					many: state.canSelectMany,
					items: (state.items as { label?: string; description?: string; detail?: string; kind?: number; alwaysShow?: boolean }[]).map((i) => ({ label: String(i?.label ?? ''), description: i?.description ?? i?.detail, separator: i?.kind === -1 || undefined, always: i?.alwaysShow || undefined })),
					selected: (state.selectedItems as unknown[]).map((i) => (state.items as unknown[]).indexOf(i)).filter((i) => i >= 0)
				});
			});
		};
		const hide = () => {
			if (!visible) return;
			visible = false;
			b.notify('input.hide', id);
			events.hide.fire();
		};
		inputs.set(id, {
			event(name, value) {
				if (name === 'value') {
					state.value = String(value);
					events.value.fire(String(value));
				} else if (name === 'accept') {
					if (kind === 'pick') {
						state.selectedItems = (value as number[]).map((i) => (state.items as unknown[])[i]).filter((i) => i !== undefined);
						state.activeItems = state.selectedItems;
						events.active.fire(state.activeItems);
						events.selection.fire(state.selectedItems);
					} else state.value = String(value);
					events.accept.fire();
					// Still wanted (a next step, a wrong value): it opens again with what the extension set.
					push();
				} else if (name === 'cancel') hide();
			}
		});
		const methods: Record<string, unknown> = {
			show() {
				visible = true;
				push();
			},
			hide,
			dispose() {
				hide();
				inputs.delete(id);
			},
			onDidAccept: events.accept.event,
			onDidHide: events.hide.event,
			onDidChangeValue: events.value.event,
			onDidChangeActive: events.active.event,
			onDidChangeSelection: events.selection.event,
			onDidTriggerButton: events.button.event,
			onDidTriggerItemButton: events.itemButton.event
		};
		return new Proxy(state, {
			get: (t, p) => (typeof p === 'string' && p in methods ? methods[p] : t[p as string]),
			has: (t, p) => p in t || p in methods,
			set(t, p, v) {
				t[p as string] = v;
				push();
				return true;
			}
		});
	}

	// ---- from the app ------------------------------------------------------------------------

	function receive(name: string, args: unknown[]): void {
		const id = String(args[0] ?? '');
		switch (name) {
			case 'webview.message':
				webviews.get(id)?.message.fire(unpackBytes(args[1]));
				return;
			case 'webview.closed':
				closeWebview(id);
				return;
			case 'webview.state': {
				const record = webviews.get(id);
				if (!record || (record.visible === args[1] && record.active === args[2])) return;
				record.visible = !!args[1];
				record.active = !!args[2];
				record.state.fire(record.owner);
				return;
			}
			case 'terminal.closed':
				terminals.get(id)?.exit(typeof args[1] === 'number' ? args[1] : undefined);
				return;
			case 'terminal.input':
				terminals.get(id)?.input(String(args[1]));
				return;
			case 'terminal.opened':
			case 'terminal.size':
				terminals.get(id)?.resize(Number(args[1]), Number(args[2]), name === 'terminal.opened');
				return;
			case 'input':
				inputs.get(id)?.event(String(args[1]), args[2]);
				return;
			case 'tree.selected':
			case 'tree.expanded':
			case 'tree.visible':
			case 'tree.checked': {
				const record = trees.get(id);
				if (!record) return;
				if (name === 'tree.visible') {
					record.visible = !!args[1];
					record.events.visible.fire({ visible: record.visible });
					return;
				}
				const element = record.elements.get(String(args[1]))?.element;
				if (element === undefined) return;
				if (name === 'tree.selected') {
					record.selection = [element];
					record.events.selection.fire({ selection: record.selection });
				} else if (name === 'tree.checked') record.events.checkbox.fire({ items: [[element, args[2] ? 1 : 0]] });
				else (args[2] ? record.events.expand : record.events.collapse).fire({ element });
			}
		}
	}

	async function answer(name: string, args: unknown[]): Promise<unknown> {
		if (name.startsWith('custom.')) return custom.answer(name, args);
		const id = String(args[0] ?? '');
		switch (name) {
			case 'tree.children':
				return treeChildren(id, args[1] ? String(args[1]) : undefined);
			case 'tree.open': {
				const command = trees.get(id)?.elements.get(String(args[1]))?.item?.command as CommandLike | undefined;
				if (command?.command) await b.runCommand(command.command, command.arguments ?? []);
				return undefined;
			}
			case 'tree.run': {
				const element = trees.get(id)?.elements.get(String(args[1]))?.element;
				return b.runCommand(String(args[2]), element === undefined ? [] : [element, [element]]);
			}
			case 'view.resolve':
				return resolveView(id, String(args[1]));
		}
		return undefined;
	}

	return {
		receive,
		answer,
		createTerminal,
		terminalEvents,
		get terminals() {
			return [...terminals.values()].map((t) => t.terminal);
		},
		get activeTerminal() {
			return activeTerminal;
		},
		/** The parts of `vscode.window` one extension gets. */
		windowOf: (extension: string, folder: string) => ({
			registerTreeDataProvider: (view: string, provider: TreeProvider) => registerTree(extension, view, provider),
			createTreeView: (view: string, options: { treeDataProvider: TreeProvider }) => createTreeView(extension, view, options),
			createWebviewPanel: (viewType: string, title: string, show: unknown, options?: WebviewData['options']) => createWebviewPanel(folder, viewType, title, show, options),
			registerWebviewViewProvider(view: string, provider: { resolveWebviewView(view: unknown, context: unknown, token: unknown): unknown }) {
				viewProviders.set(view, { extension, folder, provider });
				b.notify('tree.changed', view, undefined);
				return new Disposable(() => viewProviders.delete(view));
			},
			registerCustomEditorProvider: (viewType: string, provider: Parameters<typeof custom.register>[3]) => custom.register(extension, folder, viewType, provider),
			// Webview tabs do not come back after a restart, so there is nothing to restore.
			registerWebviewPanelSerializer: () => new Disposable(),
			createTerminal: (first?: unknown, shellPath?: string) => createTerminal(extension, first, shellPath),
			createQuickPick: () => createInput('pick'),
			createInputBox: () => createInput('box')
		})
	};
}

/**
 * What extensions show in the app: panels for their views, tabs for their
 * webviews, terminals, and pick lists they build themselves. The
 * extension's side of this is in `ui.ts`.
 */
import Blocks from '@lucide/svelte/icons/blocks';
import type { Component } from 'svelte';
import type { Application } from '#lib/app/application.svelte.ts';
import { DisposableStore, toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import { TERMINAL_PANEL, terminalService } from '#lib/modules/terminal/index.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import { codicon } from '../codicons';
import { pictureIcon } from '../ExtensionFileIcon.svelte';
import type { InstalledExtension } from '../registry';
import type { HostKind } from './connection';
import type { TreeItemData } from './protocol';
import type { CustomEditorModel } from '../custom-editor.svelte';
import { unpackBytes } from './binary';
import { CUSTOM_EDITOR, WEBVIEW_EDITOR } from './webview-type';
import type { WhenBridge } from './when-bridge';

export const VIEW_PANEL = 'vscode.view.';

/** The host an extension runs in. */
export interface HostLink {
	kind: HostKind;
	send(name: string, ...args: unknown[]): void;
	ask<T>(name: string, ...args: unknown[]): Promise<T>;
}

export interface MenuAction {
	command: string;
	title: string;
	icon?: Component;
	group: string;
	order: number;
	/** Shown as a button in the row or title, not in a menu. */
	inline: boolean;
}

interface MenuEntry {
	menu: string;
	command: string;
	when?: string;
	group: string;
	order: number;
	title: string;
	icon?: Component;
}

export interface ViewInfo {
	id: string;
	extension: string;
	name: string;
	type: 'tree' | 'webview';
	/** Texts for while the view is empty, with conditions. */
	welcome: { contents: string; when?: string }[];
}

/** A tree view or webview view, while its panel or its extension needs it. */
export class ViewState {
	/** Counts changes; the panel asks for its rows again. */
	version = $state(0);
	/** Rows below these handles changed (a whole new version clears it). */
	stale = $state<string[]>([]);
	title = $state<string>();
	message = $state<string>();
	description = $state<string>();
	reveal = $state<{ handle?: string; select: boolean; expand: boolean; at: number }>();
	webview = $state<WebviewState>();
	/** Starting its extension failed. */
	error = $state<string>();
	constructor(readonly info: ViewInfo) {}
}

export class WebviewState {
	html = $state('');
	scripts = $state(false);
	roots = $state<string[]>([]);
	title = $state('');
	/** Set by the frame that shows it. */
	deliver: ((message: unknown) => void) | undefined;
	waiting: unknown[] = [];
	/** What the page keeps with `setState`; a frame that is made again gets it back. */
	state: unknown;
	constructor(
		readonly id: string,
		readonly link: HostLink,
		title: string
	) {
		this.title = title;
	}
	post(message: unknown) {
		if (this.deliver) this.deliver(message);
		else if (this.waiting.length < 1000) this.waiting.push(message);
	}
}

interface InputData {
	kind: 'pick' | 'box';
	title?: string;
	value: string;
	placeholder?: string;
	prompt?: string;
	password?: boolean;
	error?: string;
	busy?: boolean;
	many?: boolean;
	items: { label: string; description?: string; separator?: boolean; always?: boolean }[];
	selected: number[];
}

interface InputRecord {
	link: HostLink;
	id: string;
	data: InputData;
	open: boolean;
	answered: boolean;
	hidden: boolean;
	timer?: ReturnType<typeof setTimeout>;
}

export interface ManifestMenuItem {
	command?: string;
	submenu?: string;
	when?: string;
	group?: string;
}

/** The items of a menu with those of its submenus in their place, for places that show one list. */
export function flatMenu(menus: Record<string, ManifestMenuItem[]>, id: string, depth = 0): (ManifestMenuItem & { command: string })[] {
	const list = Array.isArray(menus[id]) ? menus[id] : [];
	return list.flatMap((item) => {
		if (item?.command) return [{ ...item, command: item.command }];
		if (!item?.submenu || depth > 3) return [];
		const both = (a?: string, b?: string) => (a && b ? `(${a}) && (${b})` : (a ?? b));
		// In a menu, not as buttons: that is where a submenu would have been.
		return flatMenu(menus, item.submenu, depth + 1).map((inner) => ({ ...inner, when: both(item.when, inner.when), group: `y_${item.submenu}` }));
	});
}

/** The page a tab shows, if an extension draws it. */
function pageIdOf(document: EditorDocument): string | undefined {
	if (document.typeId === WEBVIEW_EDITOR) return (document.model as { id: string }).id;
	return document.typeId === CUSTOM_EDITOR ? (document.model as CustomEditorModel).page?.id : undefined;
}

const strip = (label: string) => label.replace(/\$\([^)]+\)\s*/g, '');

export class ExtensionViews implements Disposable {
	#views = new Map<string, ViewState>();
	#menus: MenuEntry[] = [];
	/** The views of each group, by the group's id. */
	#containers = new Map<string, string[]>();
	/** Menus and conditions changed: views work out their buttons again. */
	version = $state(0);
	#webviews = new Map<string, WebviewState>();
	#inputs = new Map<string, InputRecord>();
	#terminals = new Map<string, { link: HostLink; id: string; ready: Promise<import('#lib/modules/terminal/terminal-service.svelte.ts').TerminalSession | undefined>; stop?: () => void }>();
	#disposables = new DisposableStore();

	constructor(
		private readonly app: Application,
		private readonly when: WhenBridge,
		/** Starts an extension and gives its host. */
		private readonly link: (extension: string) => Promise<HostLink>,
		/** Runs a command that is not registered with the app. */
		readonly runCommand: (command: string, args: unknown[]) => Promise<unknown>,
		/** Text of a manifest as safe HTML, with its command links. */
		readonly renderWelcome: (markdown: string) => string,
		/** Follows a link of such text. */
		readonly follow: (href: string) => boolean
	) {
		this.#disposables.add(
			app.events.on('document:closed', () => {
				const open = new Set(app.documents.all().map(pageIdOf));
				for (const [id, w] of this.#webviews) if (id.startsWith('webview-') && !this.#ofView(id) && !open.has(id)) this.#dropWebview(id, w, true);
			})
		);
	}

	// ---- from manifests --------------------------------------------------------------------

	icon(extension: string, icon: unknown): Component | undefined {
		if (typeof icon === 'string') {
			const named = /^\$\(([^)]+)\)$/.exec(icon);
			return named ? codicon(named[1]!) : pictureIcon(extension, icon, icon);
		}
		const { light, dark } = (icon ?? {}) as { light?: string; dark?: string };
		return light || dark ? pictureIcon(extension, light ?? dark!, dark ?? light!) : undefined;
	}

	/** Panels, view buttons and context menus an extension's manifest declares. */
	contribute(ext: InstalledExtension, store: DisposableStore): number {
		const contributes = (ext.manifest.contributes ?? {}) as Record<string, unknown>;
		const label = ext.manifest.displayName ?? ext.manifest.name;
		const containers = new Map<string, { title?: string; icon?: string; place: string }>();
		for (const [place, list] of Object.entries((contributes.viewsContainers ?? {}) as Record<string, { id?: string; title?: string; icon?: string }[]>))
			for (const c of Array.isArray(list) ? list : []) if (c?.id) containers.set(c.id, { ...c, place });
		const shown = new Set<string>();
		const welcome = (Array.isArray(contributes.viewsWelcome) ? contributes.viewsWelcome : []) as { view?: string; contents?: string; when?: string }[];
		let count = 0;
		for (const [container, list] of Object.entries((contributes.views ?? {}) as Record<string, { id?: string; name?: string; type?: string; icon?: string }[]>)) {
			const home = containers.get(container);
			for (const view of Array.isArray(list) ? list : []) {
				if (!view?.id || this.#views.has(view.id)) continue;
				const state = new ViewState({
					id: view.id,
					extension: ext.id,
					name: view.name ?? view.id,
					type: view.type === 'webview' ? 'webview' : 'tree',
					welcome: welcome.filter((w) => w.view === view.id && w.contents).map((w) => ({ contents: w.contents!, when: w.when }))
				});
				this.#views.set(view.id, state);
				this.#containers.set(container, [...(this.#containers.get(container) ?? []), view.id]);
				const title = view.name || home?.title || label;
				store.add(
					this.app.panels.register({
						id: `${VIEW_PANEL}${view.id}`,
						title: home?.title && home.title !== title ? `${home.title}: ${title}` : title,
						icon: this.icon(ext.id, view.icon ?? home?.icon) ?? Blocks,
						defaultLocation: home?.place === 'panel' ? 'bottom' : home?.place === 'secondarySidebar' ? 'right' : 'left',
						owner: 'vscode-extensions',
						component: () => import('../ExtensionView.svelte')
					})
				);
				store.add(
					toDisposable(() => {
						this.#views.delete(view.id!);
						this.#containers.set(container, (this.#containers.get(container) ?? []).filter((v) => v !== view.id));
						this.version++;
					})
				);
				// A group of views of its own gets one button, as in VS Code's activity bar.
				if (home && home.place !== 'panel' && !shown.has(container)) {
					shown.add(container);
					const panel = `${VIEW_PANEL}${view.id}`;
					store.add(
						this.app.toolbar.register({
							id: `vscode.container.${container}`,
							label: home.title ?? title,
							zone: ToolbarZones.start,
							order: 42,
							command: `workbench.panel.${panel}.toggle`,
							toggled: `panelShown.${panel}`,
							icon: this.icon(ext.id, home.icon) ?? Blocks,
							owner: 'vscode-extensions'
						})
					);
				}
				count++;
			}
		}
		const commands = new Map((Array.isArray(contributes.commands) ? (contributes.commands as { command?: string; title?: string; icon?: unknown }[]) : []).map((c) => [c.command, c]));
		const entries: MenuEntry[] = [];
		for (const menu of ['view/title', 'view/item/context']) {
			for (const item of flatMenu((contributes.menus ?? {}) as Record<string, ManifestMenuItem[]>, menu)) {
				const command = commands.get(item.command);
				const [group, order] = (item.group ?? '').split('@');
				entries.push({ menu, command: item.command, when: item.when, group: group || 'z', order: Number(order) || 0, title: strip(String(command?.title ?? item.command)), icon: this.icon(ext.id, command?.icon) });
			}
		}
		this.#menus.push(...entries);
		store.add(toDisposable(() => (this.#menus = this.#menus.filter((m) => !entries.includes(m)))));
		this.version++;
		return count;
	}

	view(id: string): ViewState | undefined {
		void this.version;
		return this.#views.get(id);
	}

	/** The view that shows a group of views. */
	firstOf(container: string): string | undefined {
		return this.#containers.get(container)?.[0];
	}

	/** Buttons and menu items for a view, or for one of its rows. */
	actions(menu: 'view/title' | 'view/item/context', keys: { view: string; viewItem?: string }): MenuAction[] {
		void this.version;
		return this.#menus
			.filter((m) => m.menu === menu && this.when.holds(m.when, keys))
			.map((m) => ({ ...m, inline: m.group.startsWith(menu === 'view/title' ? 'navigation' : 'inline') }))
			.sort((a, b) => a.group.localeCompare(b.group) || a.order - b.order)
			// Once as a button and once in the menu is fine; twice in the same place is not.
			.filter((m, i, all) => all.findIndex((other) => other.command === m.command && other.inline === m.inline) === i);
	}

	holds(when: string | undefined, view: string): boolean {
		void this.version;
		return this.when.holds(when, { view });
	}

	// ---- for the panels --------------------------------------------------------------------

	async children(view: ViewState, handle?: string): Promise<TreeItemData[] | null> {
		return (await this.link(view.info.extension)).ask('tree.children', view.info.id, handle);
	}

	async tell(view: ViewState, name: string, ...args: unknown[]): Promise<void> {
		(await this.link(view.info.extension)).send(name, view.info.id, ...args);
	}

	/** Runs a row's own command, or a command of its menu on it. */
	async run(view: ViewState, handle: string, command?: string): Promise<void> {
		try {
			const link = await this.link(view.info.extension);
			await (command ? link.ask('tree.run', view.info.id, handle, command) : link.ask('tree.open', view.info.id, handle));
		} catch (error) {
			this.app.reportError(error, `${view.info.name}: the command failed`);
		}
	}

	/** Lets the extension fill a webview view. False while it has not registered it. */
	async openView(view: ViewState): Promise<boolean> {
		if (view.webview) return true;
		const link = await this.link(view.info.extension);
		const id = `webview-${crypto.randomUUID()}`;
		const webview = new WebviewState(id, link, view.info.name);
		this.#webviews.set(id, webview);
		if (await link.ask<boolean>('view.resolve', view.info.id, id)) {
			view.webview = webview;
			return true;
		}
		this.#webviews.delete(id);
		return false;
	}

	/** A page for a tab that is there already. */
	addPage(link: HostLink, title: string): WebviewState {
		const page = new WebviewState(`webview-${crypto.randomUUID()}`, link, title);
		this.#webviews.set(page.id, page);
		return page;
	}

	/** The page of a tab goes, the tab stays. */
	dropPage(page: WebviewState): void {
		if (this.#webviews.get(page.id) === page) this.#dropWebview(page.id, page, true);
	}

	webview(id: string): WebviewState | undefined {
		void this.version;
		return this.#webviews.get(id);
	}

	#ofView(id: string): ViewState | undefined {
		return [...this.#views.values()].find((v) => v.webview?.id === id);
	}

	#dropWebview(id: string, webview: WebviewState, tell: boolean) {
		this.#webviews.delete(id);
		webview.deliver = undefined;
		if (tell) webview.link.send('webview.closed', id);
		const view = this.#ofView(id);
		if (view) view.webview = undefined;
		this.version++;
	}

	/** Its host stopped: nothing answers for these any more. */
	dropHost(kind: HostKind): void {
		for (const [id, w] of [...this.#webviews]) {
			if (w.link.kind !== kind) continue;
			this.#dropWebview(id, w, false);
			// A file stays open: its extension can show it again.
			if (!this.app.documents.all().some((d) => d.typeId === CUSTOM_EDITOR && pageIdOf(d) === id)) this.#closeTab(id);
		}
		for (const [key, t] of [...this.#terminals]) {
			if (t.link.kind !== kind) continue;
			t.stop?.();
			this.#terminals.delete(key);
		}
		for (const [key, i] of [...this.#inputs]) if (i.link.kind === kind) this.#hideInput(key);
		for (const v of this.#views.values()) {
			v.title = v.message = v.description = undefined;
			v.version++;
		}
	}

	#closeTab(id: string) {
		for (const viewId of [...this.app.editorArea.viewIds]) {
			const document = this.app.editorArea.documentOfView(viewId);
			if (document && pageIdOf(document) === id) void this.app.editorArea.closeView(viewId, { force: true });
		}
	}

	#openTab(id: string, title: string) {
		const open = this.app.documents.all().find((d) => pageIdOf(d) === id);
		if (open) return void this.app.editorArea.openDocument(open);
		this.app.editorArea.open({ typeId: WEBVIEW_EDITOR, title, singletonKey: `${WEBVIEW_EDITOR}:${id}`, model: { id } });
	}

	// ---- calls from the hosts --------------------------------------------------------------

	/** Handles a call about views; undefined when it is about something else. */
	handle(link: HostLink, method: string, args: unknown[]): boolean {
		const id = String((args[0] as { id?: string })?.id ?? args[0] ?? '');
		switch (method) {
			case 'tree.changed': {
				const view = this.#views.get(id);
				if (!view) return true;
				if (args[1]) view.stale = [...view.stale, String(args[1])];
				else {
					view.stale = [];
					view.version++;
				}
				return true;
			}
			case 'tree.state': {
				const view = this.#views.get(id);
				const s = (args[1] ?? {}) as { title?: string; message?: string; description?: string };
				if (!view) return true;
				view.title = s.title ?? view.title;
				view.message = s.message;
				view.description = s.description;
				return true;
			}
			case 'tree.reveal': {
				const view = this.#views.get(id);
				const how = (args[2] ?? {}) as { select: boolean; focus: boolean; expand: boolean };
				if (!view) return true;
				if (how.focus) this.app.workbench.showPanel(`${VIEW_PANEL}${id}`);
				view.reveal = { handle: args[1] ? String(args[1]) : undefined, select: how.select, expand: how.expand, at: Date.now() };
				return true;
			}
			case 'view.show':
				if (this.#views.has(id)) this.app.workbench.showPanel(`${VIEW_PANEL}${id}`);
				return true;
			case 'webview.open': {
				const o = args[0] as { title: string };
				this.#webviews.set(id, new WebviewState(id, link, o.title));
				this.version++;
				this.#openTab(id, o.title);
				return true;
			}
			case 'webview.update': {
				const webview = this.#webviews.get(id);
				const o = args[1] as { html: string; scripts: boolean; roots: string[] };
				if (!webview || webview.link.kind !== link.kind) return true;
				webview.scripts = o.scripts;
				webview.roots = o.roots;
				webview.html = o.html;
				return true;
			}
			case 'webview.post':
				this.#webviews.get(id)?.post(unpackBytes(args[1]));
				return true;
			case 'webview.title': {
				const webview = this.#webviews.get(id);
				if (!webview) return true;
				webview.title = String(args[1]);
				for (const d of this.app.documents.all()) if (d.typeId === WEBVIEW_EDITOR && (d.model as { id: string }).id === id) d.title = webview.title;
				return true;
			}
			case 'webview.reveal': {
				const webview = this.#webviews.get(id);
				if (webview) this.#openTab(id, webview.title);
				return true;
			}
			case 'webview.close': {
				const webview = this.#webviews.get(id);
				if (webview) this.#dropWebview(id, webview, false);
				this.#closeTab(id);
				return true;
			}
			case 'input.show':
				this.#showInput(link, id, args[1] as InputData);
				return true;
			case 'input.hide':
				this.#hideInput(`${link.kind}:${id}`);
				return true;
		}
		if (method.startsWith('terminal.')) {
			// The web host is a sandbox: a terminal would let its extensions out of it.
			if (link.kind !== 'node') throw new Error('Extensions in the sandbox cannot use terminals');
			this.#terminal(link, method, id, args);
			return true;
		}
		return false;
	}

	#terminal(link: HostLink, method: string, id: string, args: unknown[]) {
		const key = `${link.kind}:${id}`;
		if (method === 'terminal.create') {
			const { name, cwd, drawn } = args[1] as { name: string; cwd?: string; drawn?: boolean };
			const record: { link: HostLink; id: string; ready: ReturnType<typeof start>; stop?: () => void } = { link, id, ready: undefined as never };
			const start = async () => {
				await this.app.modules.activate('terminal');
				const service = terminalService();
				const session = drawn
					? service?.createDrawn(name, {
							write: async (data) => link.send('terminal.input', id, data),
							resize: async (columns, rows) => link.send('terminal.size', id, columns, rows),
							kill: async () => undefined
						})
					: await service?.create(cwd ?? this.app.project.root);
				if (session && drawn) link.send('terminal.opened', id, session.term.cols, session.term.rows);
				if (!session) return undefined;
				// Its own: it does not follow the open file or get reused.
				session.used = true;
				session.title = name;
				record.stop = $effect.root(() => {
					$effect(() => {
						const gone = session.exited || !terminalService()?.sessions.includes(session);
						if (!gone || !this.#terminals.delete(key)) return;
						link.send('terminal.closed', id, session.exited ? 0 : undefined);
						queueMicrotask(() => record.stop?.());
					});
				});
				return session;
			};
			this.#terminals.set(key, record);
			record.ready = start().catch((error) => {
				this.app.reportError(error, 'The terminal could not be opened');
				return undefined;
			});
			return;
		}
		const record = this.#terminals.get(key);
		void record?.ready.then(async (session) => {
			if (!session) return;
			if (method === 'terminal.data') session.term.write(String(args[1]));
			else if (method === 'terminal.name') session.title = String(args[1]);
			else if (method === 'terminal.ended') {
				record.stop?.();
				this.#terminals.delete(key);
				if (args[2]) session.end(typeof args[1] === 'number' ? args[1] : undefined);
				else await terminalService()?.kill(session);
			} else if (method === 'terminal.send') await session.process?.write(`${String(args[1])}${args[2] ? '\r' : ''}`);
			else if (method === 'terminal.show') {
				const service = terminalService();
				if (service) service.activeId = session.id;
				this.app.workbench.showPanel(TERMINAL_PANEL);
			} else if (method === 'terminal.close') {
				record.stop?.();
				this.#terminals.delete(key);
				await terminalService()?.kill(session);
			}
		});
	}

	// ---- pick lists and input boxes --------------------------------------------------------

	#showInput(link: HostLink, id: string, data: InputData) {
		const key = `${link.kind}:${id}`;
		let record = this.#inputs.get(key);
		if (!record) this.#inputs.set(key, (record = { link, id, data, open: false, answered: false, hidden: false }));
		const typed = record.data.value !== data.value ? data.value : undefined;
		record.data = data;
		record.hidden = false;
		if (record.open) {
			// New items or a new value while it is shown.
			if (data.kind === 'pick') this.app.quickInput.setValue(typed ?? this.app.quickInput.value);
			return;
		}
		clearTimeout(record.timer);
		const now = record;
		// Right after an answer the extension often closes it: do not flash it open again.
		record.timer = setTimeout(() => void this.#openInput(now), record.answered ? 150 : 0);
	}

	#hideInput(key: string) {
		const record = this.#inputs.get(key);
		if (!record) return;
		record.hidden = true;
		clearTimeout(record.timer);
		this.#inputs.delete(key);
		if (!record.open) return;
		if (record.data.kind === 'pick') this.app.quickInput.cancel();
		else {
			const { current } = this.app.dialogs;
			if (current?.kind === 'prompt') this.app.dialogs.complete(current, undefined);
		}
	}

	async #openInput(record: InputRecord): Promise<void> {
		const answer = (name: string, value?: unknown) => record.link.send('input', record.id, name, value);
		record.open = true;
		if (record.data.kind === 'box') {
			const { data } = record;
			const text = await this.app.dialogs.prompt({ title: data.title ?? data.prompt ?? 'Input', message: [data.title ? data.prompt : undefined, data.error].filter(Boolean).join('\n') || undefined, placeholder: data.placeholder, value: data.value, password: data.password });
			record.open = false;
			if (record.hidden) return;
			if (text === undefined) {
				this.#inputs.delete(`${record.link.kind}:${record.id}`);
				return answer('cancel');
			}
			record.answered = true;
			answer('value', text);
			answer('accept', text);
			return;
		}
		const chosen = new Set(record.data.selected);
		let last = record.data.value;
		for (;;) {
			const { many } = record.data;
			const picked = await this.app.quickInput.show({
				placeholder: record.data.title ? [record.data.title, record.data.placeholder].filter(Boolean).join(': ') : record.data.placeholder,
				value: last,
				keepOrder: true,
				matchOnDescription: true,
				items: (value) => {
					if (value !== last) {
						last = value;
						record.data.value = value;
						queueMicrotask(() => answer('value', value));
					}
					let group: string | undefined;
					const items = record.data.items.flatMap((item, i) => {
						if (item.separator) {
							group = strip(item.label) || undefined;
							return [];
						}
						const row = { id: String(i), label: `${many ? (chosen.has(i) ? '✓ ' : '    ') : ''}${strip(item.label)}`, description: item.description ? strip(item.description) : undefined, group };
						group = undefined;
						return [row];
					});
					const all = record.data.items.length > 0 && record.data.items.every((i) => i.always || i.separator);
					return { items: many ? [{ id: 'done', label: `OK (${chosen.size} chosen)`, description: undefined, group: undefined }, ...items] : items, query: all ? '' : value, emptyMessage: record.data.busy ? 'Loading…' : undefined };
				}
			});
			if (picked && many && picked.id !== 'done' && !record.hidden) {
				const i = Number(picked.id);
				if (!chosen.delete(i)) chosen.add(i);
				continue;
			}
			record.open = false;
			if (record.hidden) return;
			if (!picked) {
				this.#inputs.delete(`${record.link.kind}:${record.id}`);
				return answer('cancel');
			}
			record.answered = true;
			answer('accept', many ? [...chosen] : [Number(picked.id)]);
			return;
		}
	}

	dispose(): void {
		this.dropHost('web');
		this.dropHost('node');
		this.#disposables.dispose();
	}
}

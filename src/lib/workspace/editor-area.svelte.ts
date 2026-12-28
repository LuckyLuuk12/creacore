import { dockMessages } from './dockview/messages.ts';
import { createDockview, type DockviewApi, type IDockviewPanel, type SerializedDockview } from 'dockview-core';
import type { CommandRegistry } from '#lib/core/commands/command-registry.ts';
import { ContextKeys, type ContextKeyService } from '#lib/core/context/context-key-service.ts';
import type { DialogService } from '#lib/core/dialogs/dialog-service.ts';
import type { EventBus } from '#lib/core/events/event-bus.ts';
import { DisposableStore, toDisposable, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import type { Logger } from '#lib/core/logging/log-service.ts';
import { MenuIds, isSubmenu, type MenuRegistry } from '#lib/core/menus/menu-registry.ts';
import { evaluateWhen } from '#lib/core/context/when.ts';
import { extname } from '#lib/core/paths/paths.ts';
import { isLivePath } from '#lib/app/remote-fs.ts';
import type { DocumentInit, DocumentService, EditorDocument } from './documents/document-service.svelte';
import type { EditorHandle, EditorRegistry } from './registry/editor-registry';
import { SvelteContentRenderer, SvelteTabRenderer } from './dockview/svelte-renderer.svelte';
import EditorTab from './components/EditorTab.svelte';
import EditorUnavailable from './components/EditorUnavailable.svelte';
import { wheelScrollsTabs } from './dockview/tab-wheel';
import EditorWatermark from './components/EditorWatermark.svelte';
import NewTabButton from './components/NewTabButton.svelte';
import EditorGroupMenu from './components/EditorGroupMenu.svelte';
import { mount, unmount } from 'svelte';
import './events';

export interface OpenEditorOptions {
	/** Open in a new group beside the active one. */
	split?: 'right' | 'down';
	/** Open without activating. */
	background?: boolean;
}

/** Serialised editor session (part of the session state document). */
export interface EditorSessionState {
	layout: SerializedDockview;
	documents: { viewIds: string[]; typeId: string; title: string; state: unknown }[];
}

interface EditorParams {
	documentId: string;
}

let nextViewId = 1;

/** A tab dropped onto another editor; see `EditorAreaService.addDropHandler`. */
export interface EditorDrop {
	sourceViewId: string;
	targetViewId: string;
	/** Dropped on the target's tab rather than in its content. */
	onTab: boolean;
	shiftKey: boolean;
}
export type EditorDropHandler = (drop: EditorDrop) => boolean;

export interface EditorAreaDeps {
	documents: DocumentService;
	editors: EditorRegistry;
	dialogs: DialogService;
	events: EventBus;
	context: ContextKeyService;
	commands: CommandRegistry;
	menus: MenuRegistry;
	log: Logger;
	/** Svelte context passed to mounted editors (gives them access to the app). */
	svelteContext: Map<unknown, unknown>;
	/** Called when the layout changed and the session should be saved. */
	onDidChangeLayout: () => void;
	/** A tab was dropped outside the window, at a screen position. */
	onTabDroppedOutside?: (viewId: string, screen: { x: number; y: number }) => void;
}

/**
 * The central editor area: document tabs, split editor groups and their
 * persistence. Implemented with its own dockview instance nested inside the
 * workbench dock, so documents are independent of the workspace layout
 * (switching workspaces never closes documents). See docs/architecture.md.
 */
export class EditorAreaService implements Disposable {
	readonly host: HTMLElement;
	#api: DockviewApi | undefined;
	#disposables = new DisposableStore();
	#restoring = false;
	/** View ids, the most recently active first (may hold closed ones). */
	#recent: string[] = [];

	activeViewId = $state<string | undefined>(undefined);
	/** Bumped whenever views are added/removed, for reactive consumers. */
	#version = $state(0);

	constructor(private readonly deps: EditorAreaDeps) {
		this.host = document.createElement('div');
		this.host.className = 'cc-editor-area';
		// Removing a focused element fires focusout while Svelte is still
		// updating the page, where state must not change: the context follows
		// a moment later, from where focus is then.
		const track = () => queueMicrotask(() => deps.context.set(ContextKeys.editorFocus, this.host.contains(document.activeElement)));
		this.host.addEventListener('focusin', track);
		this.host.addEventListener('focusout', track);
	}

	/** Creates the dockview instance (once). */
	initialize(): void {
		if (this.#api) return;
		const { deps } = this;
		const api = createDockview(this.host, {
			className: 'dockview-theme-creacore cc-editor-dock',
			theme: { name: 'creacore', className: 'dockview-theme-creacore', gap: 0 },
			disableFloatingGroups: true,
			noPanelsOverlay: 'watermark',
			scrollbars: 'native',
			messages: dockMessages,
			createComponent: (options) => {
				if (options.name !== 'editor') throw new Error(`Unknown editor component "${options.name}"`);
				return this.#createEditorRenderer(options.id);
			},
			createTabComponent: () =>
				new SvelteTabRenderer({
					component: EditorTab,
					context: deps.svelteContext,
					props: (init) => ({
						document: deps.documents.get((init.params as unknown as EditorParams).documentId),
						viewId: init.api.id,
						onClose: () => void this.closeView(init.api.id)
					})
				}),
			createWatermarkComponent: () => {
				const element = document.createElement('div');
				element.className = 'cc-editor-watermark';
				element.style.height = '100%';
				let instance: ReturnType<typeof mount> | undefined;
				return {
					element,
					init: () => {
						instance = mount(EditorWatermark, { target: element, context: deps.svelteContext });
					},
					dispose: () => {
						if (instance) void unmount(instance);
					}
				};
			},
			createLeftHeaderActionComponent: () => {
				const element = document.createElement('div');
				element.className = 'cc-editor-new-tab';
				element.style.height = '100%';
				let instance: ReturnType<typeof mount> | undefined;
				return {
					element,
					init: () => {
						instance = mount(NewTabButton, { target: element, context: deps.svelteContext });
					},
					dispose: () => {
						if (instance) void unmount(instance);
					}
				};
			},
			createRightHeaderActionComponent: (group) => {
				const element = document.createElement('div');
				element.className = 'cc-editor-group-actions';
				element.style.height = '100%';
				let instance: ReturnType<typeof mount> | undefined;
				return {
					element,
					init: () => {
						instance = mount(EditorGroupMenu, { target: element, props: { groupId: group.id }, context: deps.svelteContext });
					},
					dispose: () => {
						if (instance) void unmount(instance);
					}
				};
			},
			getTabContextMenuItems: ({ panel }) => this.#tabContextMenu(panel)
		});
		this.#api = api;

		this.#disposables.add(
			toDisposable(() => {
				api.dispose();
			})
		);
		const subscriptions = [
			api.onDidActivePanelChange((event) => this.#setActive(event.panel?.id)),
			api.onDidAddPanel(() => this.#version++),
			api.onDidRemovePanel((panel) => {
				this.#version++;
				const documentId = (panel.params as EditorParams | undefined)?.documentId;
				if (documentId && !this.#restoring) deps.documents.detachView(documentId, panel.id);
			}),
			api.onDidLayoutChange(() => {
				if (!this.#restoring) deps.onDidChangeLayout();
			}),
			api.onWillDrop((event) => {
				const source = event.getData()?.panelId;
				if (!source || event.kind === 'edge' || event.kind === 'header_space') return;
				// Onto a tab: that tab. Onto an editor's middle: the editor shown there.
				const target = event.kind === 'tab' ? event.panel?.id : event.position === 'center' ? event.group?.activePanel?.id : undefined;
				if (!target || target === source) return;
				const modifiers = event.nativeEvent as MouseEvent;
				for (const handler of this.#dropHandlers) {
					if (handler({ sourceViewId: source, targetViewId: target, onTab: event.kind === 'tab', shiftKey: !!modifiers.shiftKey })) {
						event.preventDefault();
						return;
					}
				}
			}),
			api.onWillDragPanel((event) => {
				if (event.nativeEvent instanceof DragEvent) this.#watchTabDrag(event.panel.id, event.nativeEvent);
			})
		];
		for (const s of subscriptions) this.#disposables.add({ dispose: () => s.dispose() });
		this.#disposables.add(wheelScrollsTabs(this.host));
	}

	#dropHandlers = new Set<EditorDropHandler>();

	/**
	 * Lets a module take over dropping one editor tab onto another editor (its
	 * tab, or the middle of its content). A handler returns true when it acted;
	 * the tab then stays where it was.
	 */
	addDropHandler(handler: EditorDropHandler): Disposable {
		this.#dropHandlers.add(handler);
		return toDisposable(() => this.#dropHandlers.delete(handler));
	}

	get api(): DockviewApi {
		if (!this.#api) throw new Error('Editor area is not initialised');
		return this.#api;
	}

	/** Open view ids, in dockview order. */
	get viewIds(): string[] {
		void this.#version;
		return this.#api?.panels.map((p) => p.id) ?? [];
	}

	get activeDocument(): EditorDocument | undefined {
		return this.activeViewId ? this.#documentOfView(this.activeViewId) : undefined;
	}

	documentOfView(viewId: string): EditorDocument | undefined {
		return this.#documentOfView(viewId);
	}

	/** Opens (or focuses, for singleton documents) a document. Returns the view id. */
	open(init: DocumentInit, options: OpenEditorOptions = {}): string {
		const document = this.deps.documents.open(init);
		return this.openDocument(document, options);
	}

	openDocument(document: EditorDocument, options: OpenEditorOptions = {}): string {
		if (!this.deps.editors.get(document.typeId)) throw new Error(`No editor registered for "${document.typeId}"`);
		if (!options.split) {
			const existing = this.viewsOfDocument(document.id)[0];
			if (existing) {
				this.api.getPanel(existing)?.api.setActive();
				return existing;
			}
		}
		return this.#addView(document, options);
	}

	viewsOfDocument(documentId: string): string[] {
		return this.#api?.panels.filter((p) => (p.params as EditorParams | undefined)?.documentId === documentId).map((p) => p.id) ?? [];
	}

	/** Opens another view of the same document (if the editor supports it). */
	duplicate(viewId: string, split: OpenEditorOptions['split'] = 'right'): string | undefined {
		const document = this.#documentOfView(viewId);
		if (!document) return undefined;
		if (!this.deps.editors.get(document.typeId)?.supportsDuplicate) {
			this.moveToNewGroup(viewId, split);
			return viewId;
		}
		this.api.getPanel(viewId)?.api.setActive();
		return this.#addView(document, { split });
	}

	moveToNewGroup(viewId: string, direction: OpenEditorOptions['split'] = 'right'): void {
		const panel = this.api.getPanel(viewId);
		if (!panel) return;
		panel.api.moveTo({ group: panel.group, position: direction === 'down' ? 'bottom' : 'right' });
	}

	/**
	 * Closes a view. When it is the last view of a dirty document the user is
	 * asked whether to save first. Resolves to false when the user cancels.
	 */
	async closeView(viewId: string, options: { force?: boolean } = {}): Promise<boolean> {
		const panel = this.#api?.getPanel(viewId);
		if (!panel) return true;
		const document = this.#documentOfView(viewId);
		if (!options.force && document?.dirty && this.deps.documents.viewCount(document.id) <= 1) {
			const choice = await this.deps.dialogs.confirm({
				title: document.canSave
					? `Do you want to save the changes to “${document.title}”?`
					: `Close “${document.title}” with unsaved changes?`,
				message: document.canSave
					? 'Your changes will be lost if you don’t save them.'
					: 'This document cannot be saved to a file. Its contents will be lost if you close it.',
				buttons: document.canSave
					? [
							{ id: 'save', label: 'Save', kind: 'primary' },
							{ id: 'discard', label: 'Don’t Save', kind: 'danger' },
							{ id: 'cancel', label: 'Cancel' }
						]
					: [
							{ id: 'discard', label: 'Close Without Saving', kind: 'danger' },
							{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
						],
				cancelId: 'cancel'
			});
			if (choice === 'cancel') return false;
			if (choice === 'save') {
				try {
					await this.deps.documents.save(document.id);
				} catch (error) {
					this.deps.log.error(`Saving "${document.title}" failed`, error);
					throw error;
				}
				// Changed again while it was written: ask again.
				if (document.dirty) return this.closeView(viewId);
			}
		}
		// The panel may have been closed while the dialog was open.
		this.#api?.getPanel(viewId)?.api.close();
		return true;
	}

	/** Closes several views sequentially; stops when the user cancels. */
	async closeViews(viewIds: string[]): Promise<boolean> {
		for (const id of viewIds) {
			if (!(await this.closeView(id))) return false;
		}
		return true;
	}

	closeAll(): Promise<boolean> {
		return this.closeViews(this.viewIds);
	}

	/** Closes the tabs of one group (the active group by default). */
	closeGroup(groupId?: string): Promise<boolean> {
		return this.closeViews(this.#groupViews(groupId));
	}

	/** Closes the tabs without unsaved changes, in one group or (without an id) everywhere. */
	closeSaved(groupId?: string): Promise<boolean> {
		const ids = groupId ? this.#groupViews(groupId) : this.viewIds;
		return this.closeViews(ids.filter((id) => !this.#documentOfView(id)?.dirty));
	}

	#groupViews(groupId?: string): string[] {
		const group = groupId ? this.#api?.getGroup(groupId) : this.#api?.activeGroup;
		return group?.panels.map((p) => p.id) ?? [];
	}

	closeOthers(viewId: string): Promise<boolean> {
		const panel = this.#api?.getPanel(viewId);
		if (!panel) return Promise.resolve(true);
		return this.closeViews(panel.group.panels.filter((p) => p.id !== viewId).map((p) => p.id));
	}

	closeToTheRight(viewId: string): Promise<boolean> {
		const panel = this.#api?.getPanel(viewId);
		if (!panel) return Promise.resolve(true);
		const panels = panel.group.panels;
		const index = panels.findIndex((p) => p.id === viewId);
		return this.closeViews(panels.slice(index + 1).map((p) => p.id));
	}

	activate(viewId: string): void {
		this.#api?.getPanel(viewId)?.api.setActive();
	}

	/** Open views, the most recently active first. */
	get recentViewIds(): string[] {
		const open = this.viewIds;
		return [...this.#recent.filter((id) => open.includes(id)), ...open.filter((id) => !this.#recent.includes(id))];
	}

	/**
	 * "Back" as in a phone browser: closes the active view (asking about
	 * unsaved changes) and shows the one active before it. False, doing
	 * nothing, when fewer than two views are open.
	 */
	goBack(): boolean {
		const current = this.activeViewId;
		const previous = this.recentViewIds.find((id) => id !== current);
		if (!current || !previous) return false;
		void this.closeView(current).then((closed) => closed && this.activate(previous));
		return true;
	}

	/** Activates the next/previous tab in the active group. */
	cycle(delta: 1 | -1): void {
		const group = this.#api?.activeGroup;
		if (!group || group.panels.length < 2) return;
		const index = group.panels.findIndex((p) => p.id === group.activePanel?.id);
		const next = group.panels[(index + delta + group.panels.length) % group.panels.length];
		next?.api.setActive();
	}

	// ---- session persistence --------------------------------------------

	serialize(): EditorSessionState | undefined {
		if (!this.#api) return undefined;
		const documents: EditorSessionState['documents'] = [];
		for (const document of this.deps.documents.all()) {
			const session = this.deps.editors.get(document.typeId)?.session;
			const viewIds = this.viewsOfDocument(document.id);
			if (!session || viewIds.length === 0 || (document.resource && isLivePath(document.resource))) continue;
			try {
				documents.push({ viewIds, typeId: document.typeId, title: document.title, state: session.save(document) });
			} catch (error) {
				this.deps.log.warn(`Could not persist "${document.title}": ${String(error)}`);
			}
		}
		return { layout: this.#api.toJSON(), documents };
	}

	/**
	 * Restores documents and the editor layout. Views whose document cannot be
	 * restored are removed after the layout is loaded.
	 */
	restore(state: EditorSessionState): void {
		const api = this.api;
		const viewToDocument = new Map<string, string>();
		for (const entry of state.documents) {
			const session = this.deps.editors.get(entry.typeId)?.session;
			const init = session?.restore(entry.state);
			if (!init) continue;
			const document = this.deps.documents.open(init);
			for (const viewId of entry.viewIds) viewToDocument.set(viewId, document.id);
		}

		// Rewrite panel params so restored views point at the new document ids.
		const layout = structuredClone(state.layout) as SerializedDockview & {
			panels: Record<string, { params?: Record<string, unknown> }>;
		};
		for (const [viewId, panel] of Object.entries(layout.panels ?? {})) {
			panel.params = { ...(panel.params ?? {}), documentId: viewToDocument.get(viewId) ?? '' };
		}

		this.#restoring = true;
		try {
			api.fromJSON(layout);
		} catch (error) {
			this.deps.log.warn(`Editor layout could not be restored: ${String(error)}`);
			api.clear();
		} finally {
			this.#restoring = false;
		}

		for (const panel of [...api.panels]) {
			const documentId = (panel.params as EditorParams | undefined)?.documentId ?? '';
			if (this.deps.documents.get(documentId)) {
				this.deps.documents.attachView(documentId, panel.id);
			} else {
				panel.api.close();
			}
			const numeric = Number(panel.id.replace(/^view-/, ''));
			if (Number.isFinite(numeric) && numeric >= nextViewId) nextViewId = numeric + 1;
		}
		// Documents restored without any surviving view are closed.
		for (const document of this.deps.documents.all()) {
			if (this.deps.documents.viewCount(document.id) === 0 && [...viewToDocument.values()].includes(document.id)) {
				this.deps.documents.close(document.id);
			}
		}
		this.#setActive(api.activePanel?.id);
	}

	dispose(): void {
		this.#disposables.dispose();
	}

	// ---- internals --------------------------------------------------------

	#addView(document: EditorDocument, options: OpenEditorOptions): string {
		const api = this.api;
		const viewId = `view-${nextViewId++}`;
		const reference = api.activeGroup;
		// Opening over a New Tab replaces it, as in a browser.
		const current = !options.split && !options.background ? reference?.activePanel : undefined;
		const placeholder =
			current && !this.deps.editors.get(document.typeId)?.replaceable && this.deps.editors.get(this.#documentOfView(current.id)?.typeId ?? '')?.replaceable
				? current
				: undefined;
		const position = options.split
			? reference
				? { referenceGroup: reference, direction: options.split === 'down' ? ('below' as const) : ('right' as const) }
				: undefined
			: placeholder
				? { referencePanel: placeholder, direction: 'within' as const, index: reference!.panels.indexOf(placeholder) + 1 }
				: reference
					? { referenceGroup: reference, direction: 'within' as const }
					: undefined;
		this.deps.documents.attachView(document.id, viewId);
		api.addPanel<EditorParams>({
			id: viewId,
			component: 'editor',
			tabComponent: 'editor-tab',
			title: document.title,
			params: { documentId: document.id },
			inactive: options.background,
			...(position ? { position } : {})
		});
		if (placeholder) void this.closeView(placeholder.id, { force: true });
		return viewId;
	}

	#documentOfView(viewId: string): EditorDocument | undefined {
		const panel = this.#api?.getPanel(viewId);
		const documentId = (panel?.params as EditorParams | undefined)?.documentId;
		return documentId ? this.deps.documents.get(documentId) : undefined;
	}

	#setActive(viewId: string | undefined): void {
		this.activeViewId = viewId;
		if (viewId) this.#recent = [viewId, ...this.#recent.filter((id) => id !== viewId && this.#api?.getPanel(id))].slice(0, 100);
		const document = viewId ? this.#documentOfView(viewId) : undefined;
		const { context } = this.deps;
		context.set(ContextKeys.activeEditor, viewId);
		context.set(ContextKeys.activeEditorType, document?.typeId);
		context.set(ContextKeys.activeEditorHasPath, !!document?.resource);
		context.set(ContextKeys.activeEditorExt, document?.resource ? extname(document.resource) : '');
		this.deps.events.emit('editor:activeChanged', { viewId, documentId: document?.id });
	}

	#createEditorRenderer(viewId: string) {
		const { deps } = this;
		const resolve = (documentId: string) => deps.documents.get(documentId);
		return new SvelteContentRenderer({
			className: 'cc-editor-content',
			context: deps.svelteContext,
			component: async (init) => {
				const document = resolve((init.params as unknown as EditorParams).documentId ?? '');
				const descriptor = document ? deps.editors.get(document.typeId) : undefined;
				if (!document || !descriptor) return EditorUnavailable as never;
				return descriptor.component();
			},
			props: (init) => {
				const document = resolve((init.params as unknown as EditorParams).documentId);
				const editorArea = this;
				const handle: EditorHandle = {
					viewId,
					document: document!,
					get visible() {
						return init.api.isVisible;
					},
					focus: () => init.api.setActive(),
					close: () => editorArea.closeView(viewId)
				};
				return { editor: handle };
			},
			onError: (error) => deps.log.error(`Editor ${viewId} failed to load`, error)
		});
	}

	/**
	 * Follows a tab drag; a drop outside the window (nothing accepted it and
	 * the pointer left the window) is handed to `onTabDroppedOutside`.
	 */
	#watchTabDrag(viewId: string, start: DragEvent): void {
		const source = start.target;
		const callback = this.deps.onTabDroppedOutside;
		if (!(source instanceof EventTarget) || !callback) return;
		// Some engines report 0,0 on dragend outside the window: keep the last real position.
		let last = { x: start.screenX, y: start.screenY };
		const onDrag = (event: DragEvent) => {
			if (event.screenX || event.screenY) last = { x: event.screenX, y: event.screenY };
		};
		const onEnd = (event: DragEvent) => {
			source.removeEventListener('drag', onDrag as EventListener);
			const point = event.screenX || event.screenY ? { x: event.screenX, y: event.screenY } : last;
			const outside =
				point.x < window.screenX ||
				point.y < window.screenY ||
				point.x > window.screenX + window.outerWidth ||
				point.y > window.screenY + window.outerHeight;
			if (event.dataTransfer?.dropEffect === 'none' && outside) callback(viewId, point);
		};
		source.addEventListener('drag', onDrag as EventListener);
		source.addEventListener('dragend', onEnd as EventListener, { once: true });
	}

	#tabContextMenu(panel: IDockviewPanel) {
		const { menus, commands, context } = this.deps;
		const items: ({ label: string; action: () => void; disabled?: boolean } | 'separator')[] = [];
		const groups = menus.groupedItems(MenuIds.editorTabContext);
		for (const group of groups) {
			const visible = group.filter((item) => !isSubmenu(item) && evaluateWhen(item.when, context) && commands.isAvailable(item.command));
			if (!visible.length) continue;
			if (items.length) items.push('separator');
			for (const item of visible) {
				if (isSubmenu(item)) continue;
				const command = commands.get(item.command);
				items.push({
					label: item.title ?? command?.title ?? item.command,
					disabled: !commands.isEnabled(item.command),
					action: () => {
						commands.execute(item.command, panel.id, ...(item.args ?? [])).catch((error: unknown) => {
							this.deps.log.error(`Command ${item.command} failed`, error);
						});
					}
				});
			}
		}
		return items;
	}
}

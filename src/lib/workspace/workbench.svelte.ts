import { dockMessages } from './dockview/messages.ts';
import { createDockview, type DockviewApi, type DockviewGroupPanel, type SerializedDockview } from 'dockview-core';
import { ContextKeys, type ContextKeyService } from '#lib/core/context/context-key-service.ts';
import { BackPriority, onBack } from '#lib/core/platform/back.ts';
import { compactLayout } from '#lib/core/platform/compact.svelte.ts';
import type { DialogService } from '#lib/core/dialogs/dialog-service.ts';
import type { EventBus } from '#lib/core/events/event-bus.ts';
import { DisposableStore, type Disposable } from '#lib/core/lifecycle/disposable.ts';
import type { Logger } from '#lib/core/logging/log-service.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import type { StateStorage } from '#lib/core/persistence/state-storage.ts';
import type { SettingsService } from '#lib/core/settings/settings-service.ts';
import type { EditorAreaService } from './editor-area.svelte';
import { filterLayout, panelsInLayout, type WorkspaceLayout } from './layout/layout-spec';
import type { PanelDescriptor, PanelHandle, PanelLocation, PanelRegistry } from './registry/panel-registry';
import type { WorkspaceRegistry } from './registry/workspace-registry';
import { SvelteContentRenderer } from './dockview/svelte-renderer.svelte';
import { GroupCollapseController, type CollapsedGroupState } from './group-collapse.svelte';
import PanelUnavailable from './components/PanelUnavailable.svelte';
import { wheelScrollsTabs } from './dockview/tab-wheel';
import './events';

/** Dockview panel id of the editor area host. */
export const EDITOR_AREA_ID = 'workbench.editorArea';
export const DEFAULT_WORKSPACE_ID = 'general';

interface CustomWorkspaceRecord {
	id: string;
	label: string;
	snapshot: SerializedDockview;
}

/** Persisted in the `workspaces` state document (independent of projects). */
export interface WorkspaceStoreData {
	activeWorkspace?: string;
	/** Last layout of each workspace, keyed by workspace id. */
	layouts: Record<string, SerializedDockview>;
	/** User-defined workspace presets. */
	custom: CustomWorkspaceRecord[];
	/** Collapsed tool-panel groups per workspace, keyed by group id. */
	collapsed: Record<string, Record<string, CollapsedGroupState>>;
	/**
	 * Default-layout panels each workspace has already offered. A panel a module
	 * adds to a default layout later is added once to the saved layout too.
	 */
	offered?: Record<string, string[]>;
}

const WORKSPACE_STORE_VERSION = 1;
const LAYOUT_SAVE_DELAY = 500;

export interface WorkbenchDeps {
	panels: PanelRegistry;
	workspaces: WorkspaceRegistry;
	editorArea: EditorAreaService;
	settings: SettingsService;
	events: EventBus;
	context: ContextKeyService;
	dialogs: DialogService;
	storage: StateStorage;
	log: Logger;
	svelteContext: Map<unknown, unknown>;
	/** Activates the module owning a panel before it is rendered. */
	ensureOwnerActive: (owner: string | undefined) => Promise<void>;
}

/**
 * The workbench dock: tool panels arranged around the editor area.
 *
 * Owns workspace switching and layout persistence. The layout of each
 * workspace is saved independently of project data and open documents.
 */
export class WorkbenchService implements Disposable {
	#api: DockviewApi | undefined;
	#store: PersistedDocument<WorkspaceStoreData>;
	#disposables = new DisposableStore();
	#saveTimer: ReturnType<typeof setTimeout> | undefined;
	#loading = false;
	#hasShownWorkspace = false;
	#collapse = new GroupCollapseController(
		() => this.#api,
		(group) => !group.panels.some((p) => p.id === EDITOR_AREA_ID),
		() => {
			if (!this.#loading) this.#scheduleLayoutSave();
			this.#syncShownPanels();
		},
		(group) => this.#isBottomPanel(group),
		(group) => this.#isHeaderless(group)
	);

	/**
	 * Side bar groups (full height at the left or right) have no tab strip
	 * unless `workbench.sidePanelTabs` is on: the toolbar switches between
	 * their panels. Stacked groups keep theirs to tell them apart.
	 */
	#isHeaderless(group: DockviewGroupPanel): boolean {
		if (this.deps.settings.get('workbench.sidePanelTabs')) return false;
		if (group.api.location.type !== 'grid' || group.panels.some((p) => p.id === EDITOR_AREA_ID)) return false;
		return this.#collapse.axisOf(group) === 'width' && !this.#isBottomPanel(group);
	}

	#syncHeaders(): void {
		const api = this.#api;
		if (!api) return;
		for (const group of api.groups) {
			if (group.panels.some((p) => p.id === EDITOR_AREA_ID)) continue;
			const hidden = this.#isHeaderless(group);
			if (group.header.hidden !== hidden) group.header.hidden = hidden;
		}
	}
	/** Panels that are the front tab of an expanded group (`panelShown.<id>` context keys). */
	#shown = new Set<string>();

	activeWorkspaceId = $state<string>(DEFAULT_WORKSPACE_ID);
	/** Front panel titles of the bottom panel while it is collapsed into the status bar. */
	mergedBottomPanels = $state<string[]>([]);
	/** Ids of tool panels currently in the layout. */
	openPanels = $state<string[]>([]);

	constructor(private readonly deps: WorkbenchDeps) {
		this.#store = new PersistedDocument<WorkspaceStoreData>(deps.storage, {
			key: 'workspaces',
			version: WORKSPACE_STORE_VERSION,
			defaults: () => ({ layouts: {}, custom: [], collapsed: {} }),
			validate: (data) => {
				const d = data as Partial<WorkspaceStoreData>;
				return {
					activeWorkspace: typeof d.activeWorkspace === 'string' ? d.activeWorkspace : undefined,
					layouts: typeof d.layouts === 'object' && d.layouts !== null ? d.layouts : {},
					custom: Array.isArray(d.custom) ? d.custom.filter((c) => c && typeof c.id === 'string') : [],
					collapsed: typeof d.collapsed === 'object' && d.collapsed !== null ? d.collapsed : {},
					offered: typeof d.offered === 'object' && d.offered !== null ? d.offered : {}
				};
			},
			onError: (error, phase) => deps.log.error(`Workspace state ${phase} failed`, error)
		});
	}

	/** Loads persisted workspace state and registers user workspaces. */
	async load(): Promise<void> {
		await this.#store.load();
		for (const record of this.#store.value.custom) this.#registerCustom(record);
	}

	/** Creates the dock inside `element` and shows the initial workspace. */
	attach(element: HTMLElement, initialWorkspace?: string): void {
		if (this.#api) throw new Error('Workbench is already attached');
		const { deps } = this;
		deps.editorArea.initialize();

		const api = createDockview(element, {
			className: 'dockview-theme-creacore cc-workbench-dock',
			theme: { name: 'creacore', className: 'dockview-theme-creacore', gap: 0 },
			scrollbars: 'native',
			messages: dockMessages,
			noPanelsOverlay: 'emptyGroup',
			proportionalLayout: false,
			createComponent: (options) => {
				if (options.name === 'editor-area') return this.#createEditorAreaRenderer();
				return this.#createPanelRenderer(options.id);
			},
			createRightHeaderActionComponent: (group) => this.#collapse.createHeaderActions(group),
			getTabContextMenuItems: ({ panel, group }) => {
				if (panel.id === EDITOR_AREA_ID) return [];
				const collapsed = this.#collapse.isCollapsed(group.id);
				const hidden = this.deps.panels
					.all()
					.filter((d) => !api.getPanel(d.id))
					.map((d) => ({ label: `Show ${d.title}`, action: () => this.showPanel(d.id) }));
				return [
					{ label: `Hide ${panel.title ?? panel.id}`, action: () => panel.api.close() },
					'closeOthers',
					'separator',
					{ label: collapsed ? 'Expand Group' : 'Collapse Group', action: () => this.#collapse.toggle(group) },
					'maximize',
					'float',
					...(hidden.length ? (['separator', ...hidden] as const) : [])
				];
			}
		});
		this.#api = api;
		this.#disposables.add({ dispose: () => api.dispose() });

		const subs = [
			api.onDidLayoutChange(() => {
				if (!this.#loading) this.#scheduleLayoutSave();
				this.#syncShownPanels();
				this.#syncHeaders();
				// Phone layout: closing the full-screen view shows the editors again.
				if (compactLayout.active && !api.hasMaximizedGroup()) queueMicrotask(() => this.#applyCompact());
			}),
			api.onDidAddPanel((panel) => {
				this.#syncOpenPanels();
				if (panel.id !== EDITOR_AREA_ID) deps.events.emit('panel:visibilityChanged', { panelId: panel.id, visible: true });
			}),
			api.onDidRemovePanel((panel) => {
				this.#syncOpenPanels();
				if (panel.id !== EDITOR_AREA_ID) deps.events.emit('panel:visibilityChanged', { panelId: panel.id, visible: false });
			}),
			api.onDidRemoveGroup(() => this.#collapse.prune()),
			api.onDidActivePanelChange((event) => {
				const id = event.panel?.id;
				deps.context.set(ContextKeys.activePanel, id === EDITOR_AREA_ID ? undefined : id);
				this.#syncShownPanels();
			})
		];
		for (const s of subs) this.#disposables.add({ dispose: () => s.dispose() });
		this.#disposables.add(wheelScrollsTabs(element));
		this.#disposables.add(
			deps.settings.onDidChange(({ keys }) => {
				if (!keys.includes('workbench.sidePanelTabs')) return;
				this.#syncHeaders();
				this.#collapse.repin();
			})
		);

		const target = initialWorkspace ?? this.#store.value.activeWorkspace ?? DEFAULT_WORKSPACE_ID;
		this.#showWorkspace(this.#resolveWorkspaceId(target));

		// Phone layout: one view at a time, by maximizing its group.
		this.#disposables.add({ dispose: compactLayout.onChange(() => this.#applyCompact()) });
		// Back from a full-screen panel returns to the editors.
		this.#disposables.add({
			dispose: onBack(() => {
				if (!compactLayout.active || this.#editorsShown) return false;
				this.showEditors();
				return true;
			}, BackPriority.workbench)
		});
		this.#disposables.add(
			deps.events.on('editor:activeChanged', ({ viewId }) => {
				if (viewId && compactLayout.active) this.showEditors();
			})
		);
		this.#applyCompact();
	}

	// ---- phone layout -------------------------------------------------------

	/** Shows the editors; in the phone layout they fill the screen. */
	showEditors(): void {
		const area = this.#api?.getPanel(EDITOR_AREA_ID);
		if (!area) return;
		if (compactLayout.active) this.#maximize(area);
		else area.group.api.setActive();
	}

	#maximize(panel: NonNullable<ReturnType<DockviewApi['getPanel']>>): void {
		const api = this.#api;
		if (!api) return;
		if (api.hasMaximizedGroup() && panel.group.api.isMaximized()) return;
		api.maximizeGroup(panel);
		this.#syncShownPanels();
	}

	#applyCompact(): void {
		const api = this.#api;
		if (!api) return;
		this.deps.context.set('compactLayout', compactLayout.active);
		if (compactLayout.active) {
			if (!api.hasMaximizedGroup()) this.showEditors();
		} else if (api.hasMaximizedGroup()) {
			api.exitMaximizedGroup();
		}
		this.#syncShownPanels();
	}

	get isAttached(): boolean {
		return !!this.#api;
	}

	get api(): DockviewApi {
		if (!this.#api) throw new Error('Workbench is not attached');
		return this.#api;
	}

	// ---- workspaces -------------------------------------------------------

	switchWorkspace(workspaceId: string): void {
		if (!this.deps.workspaces.get(workspaceId)) throw new Error(`Unknown workspace "${workspaceId}"`);
		if (workspaceId === this.activeWorkspaceId) return;
		// The previous workspace may be gone (its module was disabled): keep its layout as it was.
		if (this.deps.workspaces.get(this.activeWorkspaceId)) this.#captureLayout();
		this.#showWorkspace(workspaceId);
	}

	/** Restores the default arrangement of the active workspace. */
	resetLayout(): void {
		const id = this.activeWorkspaceId;
		delete this.#store.value.layouts[id];
		delete this.#store.value.collapsed[id];
		this.#applyDefaultLayout(id);
		this.#captureLayout();
		this.deps.events.emit('workspace:layoutReset', { workspaceId: id });
	}

	/** Saves the current arrangement as a new user workspace and switches to it. */
	saveLayoutAsWorkspace(label: string): string {
		const trimmed = label.trim();
		if (!trimmed) throw new Error('Workspace name must not be empty');
		const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';
		const id = `custom.${slug}-${Date.now().toString(36)}`;
		const snapshot = this.api.toJSON();
		const record: CustomWorkspaceRecord = { id, label: trimmed, snapshot };
		this.#store.update((data) => {
			data.custom.push(record);
			data.layouts[id] = snapshot;
		});
		this.#registerCustom(record);
		this.#captureLayout();
		this.#showWorkspace(id);
		return id;
	}

	async deleteCustomWorkspace(workspaceId: string): Promise<boolean> {
		const record = this.#store.value.custom.find((c) => c.id === workspaceId);
		if (!record) return false;
		const choice = await this.deps.dialogs.confirm({
			title: `Delete workspace “${record.label}”?`,
			message: 'The layout preset is removed. Open documents are not affected.',
			buttons: [
				{ id: 'delete', label: 'Delete', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'delete') return false;
		if (this.activeWorkspaceId === workspaceId) this.#showWorkspace(DEFAULT_WORKSPACE_ID);
		this.#store.update((data) => {
			data.custom = data.custom.filter((c) => c.id !== workspaceId);
			delete data.layouts[workspaceId];
		});
		this.#customRegistrations.get(workspaceId)?.dispose();
		this.#customRegistrations.delete(workspaceId);
		return true;
	}

	isCustomWorkspace(workspaceId: string): boolean {
		return this.#store.value.custom.some((c) => c.id === workspaceId);
	}

	// ---- collapsing ---------------------------------------------------------

	/** Collapses or expands the group of a panel (default: the active tool panel). */
	toggleGroupCollapse(panelId?: string): void {
		const api = this.api;
		const panel = panelId ? api.getPanel(panelId) : api.activePanel;
		if (!panel || panel.id === EDITOR_AREA_ID) return;
		this.#collapse.toggle(panel.group);
	}

	/**
	 * Collapses or expands the bottom panel area. Opens the Output panel
	 * when there is no bottom group.
	 */
	toggleBottomCollapse(fallbackPanel?: string): void {
		const api = this.api;
		const bottom = api.groups.filter((g) => this.#isBottomPanel(g));
		if (!bottom.length) {
			if (fallbackPanel) this.showPanel(fallbackPanel);
			return;
		}
		const anyExpanded = bottom.some((g) => !this.#collapse.isCollapsed(g.id));
		for (const group of bottom) {
			if (anyExpanded) this.#collapse.collapse(group);
			else this.#collapse.expand(group);
		}
	}

	/** A tool group along the bottom of the dock, at least half its width. */
	#isBottomPanel(g: DockviewGroupPanel): boolean {
		const api = this.#api;
		if (!api || g.panels.some((p) => p.id === EDITOR_AREA_ID)) return false;
		const box = g.api.boundingBox;
		return (
			this.#collapse.axisOf(g) === 'height' &&
			this.#collapse.edgeOf(g) === 'bottom' &&
			g.api.location.type === 'grid' &&
			g.width >= api.width * 0.5 &&
			box !== undefined &&
			box.top + g.height >= api.height - 2
		);
	}

	isGroupCollapsed(panelId: string): boolean {
		const group = this.#api?.getPanel(panelId)?.group;
		return !!group && this.#collapse.isCollapsed(group.id);
	}

	// ---- panels -----------------------------------------------------------

	isPanelOpen(panelId: string): boolean {
		return this.openPanels.includes(panelId);
	}

	/** Shows a panel (adding it at its default location if necessary) and focuses it. */
	showPanel(panelId: string): void {
		const api = this.api;
		const existing = api.getPanel(panelId);
		if (existing) {
			if (this.#collapse.isCollapsed(existing.group.id)) this.#collapse.expand(existing.group);
			existing.api.setActive();
			if (compactLayout.active) this.#maximize(existing);
			return;
		}
		const descriptor = this.deps.panels.get(panelId);
		if (!descriptor) throw new Error(`Unknown panel "${panelId}"`);
		this.#addPanel(descriptor);
		// It may have joined a collapsed group (e.g. the collapsed bottom area).
		const added = api.getPanel(panelId);
		if (added && this.#collapse.isCollapsed(added.group.id)) this.#collapse.expand(added.group);
		if (added && compactLayout.active) this.#maximize(added);
	}

	hidePanel(panelId: string): void {
		this.#api?.getPanel(panelId)?.api.close();
	}

	/**
	 * Toggle semantics, like an activity bar: a shown panel's group is
	 * collapsed (a panel in a floating or editor group is closed instead);
	 * a panel that is collapsed or behind another tab is brought to front;
	 * a closed panel is opened.
	 */
	togglePanel(panelId: string): void {
		// Phone layout: a second press goes back to the editors.
		if (compactLayout.active) return this.#shown.has(panelId) ? this.showEditors() : this.showPanel(panelId);
		const panel = this.api.getPanel(panelId);
		if (!panel) return this.showPanel(panelId);
		if (!this.#shown.has(panelId)) return this.showPanel(panelId);
		const group = panel.group;
		const collapsible = group.api.location.type === 'grid' && !group.panels.some((p) => p.id === EDITOR_AREA_ID);
		if (collapsible) this.#collapse.collapse(group);
		else this.hidePanel(panelId);
	}

	/** Whether a panel is open, in front of its group, and its group is expanded. */
	isPanelShown(panelId: string): boolean {
		return this.#shown.has(panelId);
	}

	/** Writes pending layout changes immediately (e.g. before quitting). */
	async flush(): Promise<void> {
		this.#captureLayout();
		await this.#store.flush();
	}

	dispose(): void {
		if (this.#saveTimer) clearTimeout(this.#saveTimer);
		this.#disposables.dispose();
		for (const registration of this.#customRegistrations.values()) registration.dispose();
	}

	// ---- internals --------------------------------------------------------

	#customRegistrations = new Map<string, Disposable>();
	#restoringWorkspace: string | undefined;

	#registerCustom(record: CustomWorkspaceRecord): void {
		if (this.deps.workspaces.get(record.id)) return;
		this.#customRegistrations.set(
			record.id,
			this.deps.workspaces.register({ id: record.id, label: record.label, layout: {}, custom: true, owner: 'user' })
		);
	}

	#resolveWorkspaceId(id: string): string {
		if (this.deps.workspaces.get(id)) return id;
		if (this.deps.workspaces.get(DEFAULT_WORKSPACE_ID)) return DEFAULT_WORKSPACE_ID;
		const first = this.deps.workspaces.all()[0];
		if (!first) throw new Error('No workspaces are registered');
		return first.id;
	}

	#showWorkspace(workspaceId: string): void {
		const previousId = this.#hasShownWorkspace ? this.activeWorkspaceId : undefined;
		this.#hasShownWorkspace = true;
		const saved = this.#store.value.layouts[workspaceId];
		let restored = false;
		this.#restoringWorkspace = workspaceId;
		try {
			if (saved) restored = this.#applySnapshot(saved);
			if (!restored) this.#applyDefaultLayout(workspaceId);
			this.#offerNewPanels(workspaceId, restored);
		} finally {
			this.#restoringWorkspace = undefined;
		}

		this.activeWorkspaceId = workspaceId;
		this.#store.update((data) => {
			data.activeWorkspace = workspaceId;
		});
		this.deps.settings.setActiveWorkspace(workspaceId);
		this.deps.context.set(ContextKeys.workspace, workspaceId);
		this.deps.events.emit('workspace:changed', { workspaceId, previousId });
	}

	/** Adds default-layout panels the saved layout has never had a chance to include. */
	#offerNewPanels(workspaceId: string, restored: boolean): void {
		const descriptor = this.deps.workspaces.get(workspaceId);
		if (!descriptor || descriptor.custom) return;
		const defaults = panelsInLayout(descriptor.layout).filter((id) => this.deps.panels.get(id));
		const offered = this.#store.value.offered?.[workspaceId];
		// Layouts saved before this was tracked get their missing default panels once.
		if (restored) {
			const api = this.api;
			for (const id of defaults) {
				if (offered?.includes(id) || api.getPanel(id)) continue;
				this.#addPanel(this.deps.panels.get(id)!);
			}
			this.#syncOpenPanels();
		}
		if (offered && defaults.every((id) => offered.includes(id))) return;
		this.#store.update((data) => {
			data.offered = { ...data.offered, [workspaceId]: [...new Set([...(offered ?? []), ...defaults])] };
		});
	}

	#applyDefaultLayout(workspaceId: string): void {
		const custom = this.#store.value.custom.find((c) => c.id === workspaceId);
		if (custom && this.#applySnapshot(custom.snapshot)) return;
		const descriptor = this.deps.workspaces.get(workspaceId);
		this.#buildLayout(descriptor?.layout ?? {});
	}

	/** Loads a serialised layout. Returns false if it is unusable. */
	#applySnapshot(snapshot: SerializedDockview): boolean {
		const api = this.api;
		this.#loading = true;
		try {
			api.fromJSON(snapshot);
			if (!api.getPanel(EDITOR_AREA_ID)) throw new Error('layout has no editor area');
			// Panels whose module is gone are dropped.
			for (const panel of [...api.panels]) {
				if (panel.id === EDITOR_AREA_ID) continue;
				const known = this.deps.panels.get(panel.id);
				if (!known) panel.api.close();
				// The layout may have been saved in another language.
				else if (panel.title !== known.title) panel.api.setTitle(known.title);
			}
			this.#configureEditorGroup();
			this.#collapse.restore(this.#store.value.collapsed[this.#restoringWorkspace ?? this.activeWorkspaceId]);
			return true;
		} catch (error) {
			this.deps.log.warn(`Saved layout could not be restored, using the default: ${String(error)}`);
			return false;
		} finally {
			this.#loading = false;
			this.#syncOpenPanels();
		}
	}

	#buildLayout(spec: WorkspaceLayout): void {
		const api = this.api;
		const layout = filterLayout(spec, (id) => !!this.deps.panels.get(id));
		this.#loading = true;
		try {
			api.clear();
			api.addPanel({ id: EDITOR_AREA_ID, component: 'editor-area', title: 'Editor' });
			this.#configureEditorGroup();

			const placeSide = (side: PanelLocation) => {
				const spec = layout[side];
				if (!spec) return;
				let previous: DockviewGroupPanel | undefined;
				spec.groups.forEach((groupSpec, index) => {
					let group: DockviewGroupPanel | undefined;
					groupSpec.panels.forEach((panelId, panelIndex) => {
						const descriptor = this.deps.panels.get(panelId)!;
						const position =
							panelIndex > 0 && group
								? { referenceGroup: group, direction: 'within' as const }
								: index === 0
									? side === 'bottom'
										? { direction: 'below' as const }
										: { referencePanel: EDITOR_AREA_ID, direction: side }
									: { referenceGroup: previous!, direction: side === 'bottom' ? ('right' as const) : ('below' as const) };
						const panel = api.addPanel({
							id: panelId,
							component: 'panel',
							title: descriptor.title,
							position,
							inactive: panelIndex > 0
						});
						group = panel.group;
					});
					if (group) {
						if (spec.collapsed) collapseAfterBuild.push({ group, size: spec.size });
						const active = groupSpec.active ?? groupSpec.panels[0];
						if (active) api.getPanel(active)?.api.setActive();
						if (index === 0 && spec.size) {
							group.api.setSize(side === 'bottom' ? { height: spec.size } : { width: spec.size });
						}
					}
					previous = group;
				});
			};
			const collapseAfterBuild: { group: DockviewGroupPanel; size?: number }[] = [];
			placeSide('left');
			placeSide('right');
			placeSide('bottom');
			api.getPanel(EDITOR_AREA_ID)?.api.setActive();
			this.#collapse.restore({});
			for (const { group, size } of collapseAfterBuild) this.#collapse.collapse(group, size);
		} finally {
			this.#loading = false;
			this.#syncOpenPanels();
		}
	}

	/** The editor area group has no tab header and accepts no dropped panels. */
	#configureEditorGroup(): void {
		const group = this.#api?.getPanel(EDITOR_AREA_ID)?.group;
		if (!group) return;
		group.header.hidden = true;
		group.locked = 'no-drop-target';
		// The editor area takes all size changes of the window, so tool panels
		// keep the width and height the user gave them (proportionalLayout is
		// off). Dockview has no public API for a group's priority; it reads
		// `_priority`, and a constraint change makes the grid pick it up.
		(group as unknown as { _priority?: string })._priority = 'high';
		group.api.setConstraints({ minimumWidth: 240, minimumHeight: 160 });
	}

	#addPanel(descriptor: PanelDescriptor): void {
		const api = this.api;
		const location = descriptor.defaultLocation;
		// Prefer an existing grid group that already holds panels of the same location.
		const sibling = api.panels.find((p) => {
			if (p.id === EDITOR_AREA_ID) return false;
			const d = this.deps.panels.get(p.id);
			return d?.defaultLocation === location && p.group.api.location.type === 'grid';
		});
		const position = sibling
			? { referenceGroup: sibling.group, direction: 'within' as const }
			: location === 'bottom'
				? { direction: 'below' as const }
				: { referencePanel: EDITOR_AREA_ID, direction: location };
		const panel = api.addPanel({ id: descriptor.id, component: 'panel', title: descriptor.title, position });
		if (!sibling) panel.group.api.setSize(location === 'bottom' ? { height: 220 } : { width: 280 });
	}

	#createEditorAreaRenderer() {
		const host = this.deps.editorArea.host;
		const element = document.createElement('div');
		element.className = 'cc-editor-area-slot';
		return {
			element,
			init: () => {
				// The editor area is created once and re-parented across layout
				// changes, so open documents survive workspace switches.
				element.appendChild(host);
			},
			dispose: () => {
				if (host.parentElement === element) element.removeChild(host);
			}
		};
	}

	#createPanelRenderer(panelId: string) {
		const { deps } = this;
		const descriptor = deps.panels.get(panelId);
		return new SvelteContentRenderer({
			className: 'cc-panel-content',
			context: deps.svelteContext,
			component: async () => {
				if (!descriptor) return PanelUnavailable as never;
				await deps.ensureOwnerActive(descriptor.owner);
				return descriptor.component();
			},
			props: (init) => {
				const handle: PanelHandle = {
					id: panelId,
					setTitle: (title) => init.api.setTitle(title),
					close: () => init.api.close()
				};
				return { panel: handle };
			},
			onError: (error) => deps.log.error(`Panel ${panelId} failed to load`, error)
		});
	}

	#editorsShown = true;

	#syncShownPanels(): void {
		const api = this.#api;
		if (!api) return;
		const shown = new Set<string>();
		const maximized = compactLayout.active && api.hasMaximizedGroup();
		for (const group of api.groups) {
			if (maximized && !group.api.isMaximized()) continue;
			const front = group.activePanel;
			if (front && front.id !== EDITOR_AREA_ID && !this.#collapse.isCollapsed(group.id)) shown.add(front.id);
		}
		const editors = !maximized || !!api.getPanel(EDITOR_AREA_ID)?.group.api.isMaximized();
		this.#editorsShown = editors;
		this.deps.context.set('editorsShown', editors);
		for (const id of this.#shown) if (!shown.has(id)) this.deps.context.set(`panelShown.${id}`, false);
		for (const id of shown) if (!this.#shown.has(id)) this.deps.context.set(`panelShown.${id}`, true);
		this.#shown = shown;
		const merged = this.#collapse.mergedGroups().flatMap((g) => (g.activePanel ? [g.activePanel.title ?? g.activePanel.id] : []));
		if (merged.join('|') !== this.mergedBottomPanels.join('|')) this.mergedBottomPanels = merged;
		this.deps.context.set('bottomPanelMerged', merged.length > 0);
	}

	#syncOpenPanels(): void {
		this.openPanels = (this.#api?.panels ?? []).map((p) => p.id).filter((id) => id !== EDITOR_AREA_ID);
	}

	#scheduleLayoutSave(): void {
		// The phone layout only maximizes groups: the saved (desktop) layout stays as it was.
		if (compactLayout.active) return;
		if (this.#saveTimer) clearTimeout(this.#saveTimer);
		this.#saveTimer = setTimeout(() => {
			this.#saveTimer = undefined;
			this.#captureLayout();
		}, LAYOUT_SAVE_DELAY);
	}

	#captureLayout(): void {
		if (this.#saveTimer) {
			clearTimeout(this.#saveTimer);
			this.#saveTimer = undefined;
		}
		if (!this.#api) return;
		const snapshot = this.#api.toJSON();
		const id = this.activeWorkspaceId;
		const collapsed = this.#collapse.serialize();
		this.#store.update((data) => {
			data.layouts[id] = snapshot;
			data.collapsed[id] = collapsed;
		});
	}
}

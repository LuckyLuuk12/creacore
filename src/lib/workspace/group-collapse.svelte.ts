import { mount, unmount } from 'svelte';
import type { DockviewApi, DockviewGroupPanel, IGroupHeaderProps, IHeaderActionsRenderer } from 'dockview-core';
import GroupActions from './components/GroupActions.svelte';

export type CollapseAxis = 'height' | 'width';
export type DockEdge = 'left' | 'right' | 'top' | 'bottom';

/** What is stored for a collapsed group so it can be expanded again. */
export interface CollapsedGroupState {
	axis: CollapseAxis;
	/** Size along `axis` before collapsing. */
	size: number;
	/** Header position before collapsing (width collapse turns the tab strip vertical). */
	headerPosition?: 'top' | 'bottom' | 'left' | 'right';
	/** A bottom panel collapsed away completely; the status bar offers to expand it. */
	merged?: boolean;
}

const MIN_EXPANDED = 120;

/**
 * Lets tool-panel groups of the workbench dock collapse to their tab strip.
 *
 * Dockview's own collapsing only applies to special edge groups, which
 * would restrict every side to one group. Instead a collapsed group is
 * pinned to its header size with constraints, and expanded back to the size
 * it had. Groups that span the full height of the dock (side bars) collapse
 * sideways into a vertical tab strip; all others collapse vertically.
 */
export class GroupCollapseController {
	#state = new Map<string, CollapsedGroupState>();
	#renderers = new Map<string, { props: { collapsed: boolean; axis: CollapseAxis; edge: DockEdge } }>();

	constructor(
		private readonly getApi: () => DockviewApi | undefined,
		private readonly isToolGroup: (group: DockviewGroupPanel) => boolean,
		private readonly onChange: () => void,
		/** The full-width group at the bottom of the dock: it collapses into the status bar instead of to its tab strip. */
		private readonly isBottomPanel: (group: DockviewGroupPanel) => boolean = () => false,
		/** Side bar groups shown without a tab strip: they collapse away completely. */
		private readonly isHeaderless: (group: DockviewGroupPanel) => boolean = () => false
	) {}

	/** Whether a group collapses away completely instead of to its tab strip. */
	#mergesAway(group: DockviewGroupPanel, axis: CollapseAxis): boolean {
		return axis === 'height' ? this.isBottomPanel(group) : this.isHeaderless(group);
	}

	/** Re-pins collapsed groups after their tab strips were shown or hidden. */
	repin(): void {
		const api = this.getApi();
		for (const [id, state] of this.#state) {
			const group = api?.getGroup(id) as DockviewGroupPanel | undefined;
			if (!group) continue;
			state.merged = this.#mergesAway(group, state.axis);
			this.#pin(group, state);
			this.#refresh(group);
		}
	}

	/** Header-action renderer factory for `createRightHeaderActionComponent`. */
	createHeaderActions = (group: DockviewGroupPanel): IHeaderActionsRenderer => {
		const element = document.createElement('div');
		element.className = 'cc-group-actions-host';
		let component: ReturnType<typeof mount> | undefined;
		return {
			element,
			init: (_params: IGroupHeaderProps) => {
				if (!this.isToolGroup(group)) return;
				const props = $state({
					collapsed: this.isCollapsed(group.id),
					axis: this.axisOf(group),
					edge: this.edgeOf(group)
				});
				this.#renderers.set(group.id, { props });
				component = mount(GroupActions, {
					target: element,
					props: {
						get collapsed() {
							return props.collapsed;
						},
						get axis() {
							return props.axis;
						},
						get edge() {
							return props.edge;
						},
						onToggle: () => this.toggle(group)
					}
				});
				this.#bindHeaderGestures(group);
			},
			dispose: () => {
				this.#renderers.delete(group.id);
				if (component) void unmount(component);
			}
		};
	};

	/** Collapsed bottom panels shown only as a status bar item. */
	mergedGroups(): DockviewGroupPanel[] {
		const api = this.getApi();
		return [...this.#state].flatMap(([id, state]) => {
			const group = state.merged ? (api?.getGroup(id) as DockviewGroupPanel | undefined) : undefined;
			return group ? [group] : [];
		});
	}

	isCollapsed(groupId: string): boolean {
		return this.#state.has(groupId);
	}

	toggle(group: DockviewGroupPanel): void {
		if (this.isCollapsed(group.id)) this.expand(group);
		else this.collapse(group);
	}

	/** `expandedSize` overrides the measured size to expand back to (used for default layouts). */
	collapse(group: DockviewGroupPanel, expandedSize?: number): void {
		if (this.isCollapsed(group.id) || !this.isToolGroup(group)) return;
		const axis = this.axisOf(group);
		const state: CollapsedGroupState = {
			axis,
			size: expandedSize ?? (axis === 'height' ? group.height : group.width),
			headerPosition: group.api.getHeaderPosition(),
			merged: this.#mergesAway(group, axis)
		};
		this.#state.set(group.id, state);
		this.#pin(group, state);
		this.#refresh(group);
		this.onChange();
	}

	expand(group: DockviewGroupPanel): void {
		const state = this.#state.get(group.id);
		if (!state) return;
		this.#state.delete(group.id);
		if (state.axis === 'width' && state.headerPosition) group.api.setHeaderPosition(state.headerPosition);
		group.api.setConstraints(
			state.axis === 'height'
				? { minimumHeight: MIN_EXPANDED, maximumHeight: Number.MAX_SAFE_INTEGER }
				: { minimumWidth: MIN_EXPANDED, maximumWidth: Number.MAX_SAFE_INTEGER }
		);
		const size = Math.max(state.size, MIN_EXPANDED);
		group.api.setSize(state.axis === 'height' ? { height: size } : { width: size });
		this.#refresh(group);
		this.onChange();
	}

	/** Collapsed groups of the current layout, keyed by group id (for persistence). */
	serialize(): Record<string, CollapsedGroupState> {
		const api = this.getApi();
		const result: Record<string, CollapsedGroupState> = {};
		for (const [id, state] of this.#state) if (api?.getGroup(id)) result[id] = { ...state };
		return result;
	}

	/** Re-applies collapsed state after a layout was loaded. */
	restore(saved: Record<string, CollapsedGroupState> | undefined): void {
		this.#state.clear();
		const api = this.getApi();
		if (!api) return;
		for (const [id, state] of Object.entries(saved ?? {})) {
			const group = api.getGroup(id) as DockviewGroupPanel | undefined;
			if (!group || !this.isToolGroup(group)) continue;
			state.merged = this.#mergesAway(group, state.axis);
			this.#state.set(id, state);
			this.#pin(group, state);
		}
		for (const group of api.groups) this.#refresh(group);
	}

	/** Forgets groups that no longer exist. */
	prune(): void {
		const api = this.getApi();
		for (const id of [...this.#state.keys()]) if (!api?.getGroup(id)) this.#state.delete(id);
	}

	/**
	 * A group collapses along the direction of the split it sits in: stacked
	 * groups (vertical split) shrink to their tab strip, side-by-side groups
	 * (horizontal split) shrink to a vertical tab strip. Dockview does not
	 * expose the parent orientation, so it is read from the split view DOM.
	 */
	axisOf(group: DockviewGroupPanel): CollapseAxis {
		const split = group.element.parentElement?.closest('.dv-split-view-container');
		return split?.classList.contains('dv-horizontal') ? 'width' : 'height';
	}

	edgeOf(group: DockviewGroupPanel): DockEdge {
		const box = group.element.getBoundingClientRect();
		const parent = group.element.parentElement?.closest('.dv-split-view-container')?.getBoundingClientRect();
		if (!parent) return 'bottom';
		if (this.axisOf(group) === 'width') return box.left + box.width / 2 < parent.left + parent.width / 2 ? 'left' : 'right';
		return box.top + box.height / 2 < parent.top + parent.height / 2 ? 'top' : 'bottom';
	}

	#pin(group: DockviewGroupPanel, state: CollapsedGroupState): void {
		const size = state.merged ? 0 : headerExtent();
		if (state.axis === 'height') {
			group.api.setConstraints({ minimumHeight: size, maximumHeight: size });
			group.api.setSize({ height: size });
		} else {
			const edge = this.edgeOf(group);
			if (!state.merged) group.api.setHeaderPosition(edge === 'right' ? 'right' : 'left');
			group.api.setConstraints({ minimumWidth: size, maximumWidth: size });
			group.api.setSize({ width: size });
		}
	}

	#refresh(group: DockviewGroupPanel): void {
		const renderer = this.#renderers.get(group.id);
		const collapsed = this.isCollapsed(group.id);
		group.element.classList.toggle('cc-group-collapsed', collapsed);
		group.element.classList.toggle('cc-group-merged', collapsed && !!this.#state.get(group.id)?.merged);
		if (!renderer) return;
		renderer.props.collapsed = collapsed;
		renderer.props.axis = this.#state.get(group.id)?.axis ?? this.axisOf(group);
		renderer.props.edge = this.edgeOf(group);
	}

	/** Double-clicking empty header space toggles; clicking a tab of a collapsed group expands it. */
	#bindHeaderGestures(group: DockviewGroupPanel): void {
		group.element.addEventListener('dblclick', (event) => {
			const target = event.target as HTMLElement;
			if (target.closest('.dv-void-container')) this.toggle(group);
		});
		group.element.addEventListener('click', (event) => {
			const target = event.target as HTMLElement;
			if (this.isCollapsed(group.id) && target.closest('.dv-tab')) this.expand(group);
		});
	}
}

/** Height of a tab strip, from the `--cc-size-tab` token. */
function headerExtent(): number {
	const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cc-size-tab'));
	return Number.isFinite(value) && value > 0 ? value : 32;
}

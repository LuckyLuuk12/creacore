/**
 * Declarative workspace layouts.
 *
 * Modules describe a workspace's default arrangement with plain data rather
 * than dockview API calls, so they stay independent of the docking library
 * and layouts can be validated and tested.
 *
 * The editor area is always in the centre. Each side holds a vertical stack of
 * tab groups; the bottom area spans the full window width.
 */
export interface PanelGroupSpec {
	/** Panel ids shown as tabs of one group, in order. */
	panels: string[];
	/** Initially active panel (defaults to the first). */
	active?: string;
}

export interface SideSpec {
	groups: PanelGroupSpec[];
	/** Width (left/right) or height (bottom) in pixels. */
	size?: number;
	/** Starts collapsed to its tab strip (expanded with a click on a tab). */
	collapsed?: boolean;
}

export interface WorkspaceLayout {
	left?: SideSpec;
	right?: SideSpec;
	bottom?: SideSpec;
}

/** All panel ids referenced by a layout. */
export function panelsInLayout(layout: WorkspaceLayout): string[] {
	return [layout.left, layout.right, layout.bottom].flatMap((side) => side?.groups.flatMap((g) => g.panels) ?? []);
}

/** Drops panels that are not registered, and groups that become empty. */
export function filterLayout(layout: WorkspaceLayout, isKnown: (panelId: string) => boolean): WorkspaceLayout {
	const filterSide = (side: SideSpec | undefined): SideSpec | undefined => {
		if (!side) return undefined;
		const groups = side.groups
			.map((g) => ({ ...g, panels: g.panels.filter(isKnown) }))
			.filter((g) => g.panels.length > 0);
		return groups.length ? { ...side, groups } : undefined;
	};
	return { left: filterSide(layout.left), right: filterSide(layout.right), bottom: filterSide(layout.bottom) };
}

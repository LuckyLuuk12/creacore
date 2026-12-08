import type { Application } from '#lib/app/application.svelte.ts';
import type { Disposable } from '#lib/core/lifecycle/disposable.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'workbench.layoutFollowsEditor': boolean;
	}
}

/**
 * Switches the layout to the one an editor asks for (images use the
 * Graphics layout) while such an editor is active, and back to the layout
 * the user had before when they move on to another editor.
 */
export function followEditorLayout(app: Application): Disposable {
	/** Layout to return to: the last one not chosen for an editor type. */
	let home: string | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const layoutFor = (typeId: string | undefined) =>
		typeId ? app.workspaces.all().find((w) => w.editorTypes?.includes(typeId))?.id : undefined;
	const isEditorLayout = (id: string) => !!app.workspaces.get(id)?.editorTypes?.length;

	const update = () => {
		timer = undefined;
		if (!app.settings.get('workbench.layoutFollowsEditor')) return;
		const current = app.workbench.activeWorkspaceId;
		if (!isEditorLayout(current)) home = current;
		const wanted = layoutFor(app.editorArea.activeDocument?.typeId);
		if (wanted) {
			if (wanted !== current) app.workbench.switchWorkspace(wanted);
		} else if (isEditorLayout(current)) {
			const back = home && app.workspaces.get(home) ? home : 'general';
			if (app.workspaces.get(back)) app.workbench.switchWorkspace(back);
		}
	};
	// Debounced so restoring a session or closing several tabs switches once.
	const schedule = () => {
		if (timer) clearTimeout(timer);
		timer = setTimeout(update, 120);
	};

	const subscriptions = [app.events.on('editor:activeChanged', schedule), app.settings.onDidChange(({ keys }) => { if (keys.includes('workbench.layoutFollowsEditor')) schedule(); })];
	schedule();
	return {
		dispose: () => {
			if (timer) clearTimeout(timer);
			for (const s of subscriptions) s.dispose();
		}
	};
}

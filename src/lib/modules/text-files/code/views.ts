import type { EditorView } from '@codemirror/view';
import type { Application } from '#lib/app/application.svelte.ts';

/** Live code editor views by dockview view id, for commands that act on the active editor. */
const views = new Map<string, EditorView>();

export function registerCodeView(viewId: string, view: EditorView): () => void {
	views.set(viewId, view);
	return () => {
		if (views.get(viewId) === view) views.delete(viewId);
	};
}

export function codeView(viewId: string | undefined): EditorView | undefined {
	return viewId ? views.get(viewId) : undefined;
}

export function activeCodeView(app: Application): EditorView | undefined {
	return codeView(app.editorArea.activeViewId);
}

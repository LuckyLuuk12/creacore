import type { Application } from '#lib/app/application.svelte.ts';

/** Model of singleton preference editors: optional initial state such as a search query. */
export interface SingletonEditorModel {
	query?: string;
}

/**
 * Opens (or focuses) a singleton editor such as Settings. A new query is
 * pushed into the existing document's model so the editor can react to it.
 */
export function openSingletonEditor(app: Application, typeId: string, title: string, model?: SingletonEditorModel): void {
	const existing = app.documents.findBySingletonKey(typeId);
	if (existing && model?.query !== undefined) {
		const current = existing.model as { query?: string } | undefined;
		if (current) current.query = model.query;
	}
	app.editorArea.open({ typeId, title, singletonKey: typeId, model: existing?.model ?? createSingletonModel(model) });
}

/** A reactive model, so editors can bind to its fields. */
export function createSingletonModel(model?: SingletonEditorModel): SingletonEditorModel {
	const state = $state({ query: model?.query ?? '' });
	return state;
}

import { isolateHistory, redo, undo } from '@codemirror/commands';
import type { Application } from '#lib/app/application.svelte.ts';
import type { EditorHandle } from '#lib/workspace/registry/editor-registry.ts';
import { codeView } from './code/views';
import type { TextFileModel } from './model.svelte';

/** The one range in which two texts differ. */
export function difference(before: string, after: string): { from: number; to: number; insert: string } | undefined {
	if (before === after) return undefined;
	let from = 0;
	while (from < before.length && from < after.length && before[from] === after[from]) from++;
	let to = before.length;
	let end = after.length;
	while (to > from && end > from && before[to - 1] === after[end - 1]) {
		to--;
		end--;
	}
	return { from, to, insert: after.slice(from, end) };
}

/**
 * Changes the text of an editor that shows a view of it (a drawing, a tree)
 * next to its source. The change goes through the code editor, so that both
 * share one undo history, in which it is a step of its own.
 */
export function editText(app: Application, editor: EditorHandle, text: string): void {
	const model = editor.document.model as TextFileModel;
	if (model.readOnly || !model.loaded || text === model.text) return;
	const code = codeView(editor.viewId);
	if (code) {
		const changes = difference(code.state.doc.toString(), text.replace(/\r\n?/g, '\n'));
		if (changes) code.dispatch({ changes, annotations: isolateHistory.of('full') });
		return;
	}
	model.text = text;
	editor.document.dirty = true;
	app.documents.notifyContentChanged(editor.document);
}

export function undoText(editor: EditorHandle): void {
	const code = codeView(editor.viewId);
	if (code) undo(code);
}

export function redoText(editor: EditorHandle): void {
	const code = codeView(editor.viewId);
	if (code) redo(code);
}

/** Undo and redo keys in a view next to the source. Returns whether the key was one of them. */
export function undoKey(editor: EditorHandle, event: KeyboardEvent): boolean {
	const key = event.key.toLowerCase();
	if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && key !== 'y')) return false;
	event.preventDefault();
	if (key === 'y' || event.shiftKey) redoText(editor);
	else undoText(editor);
	return true;
}

/** Whether a key press is meant for a field that takes text. */
export function inField(event: Event): boolean {
	const target = event.target as HTMLElement | null;
	return !!target?.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor');
}

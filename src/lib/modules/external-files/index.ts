import type { Application } from '#lib/app/application.svelte.ts';
import { editorsFor } from '#lib/app/editor-resolver.ts';
import {
	clipboardFilePaths,
	draggedKinds,
	draggingFiles,
	droppedItems,
	enableDropBridge,
	localPaths,
	planReceive,
	splitFolders,
	type ExternalItem
} from '#lib/app/external-files.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename } from '#lib/core/paths/paths.ts';
import type { EditorDocument } from '#lib/workspace/documents/document-service.svelte.ts';
import type { DockviewGroupPanel } from 'dockview-core';

const IMAGE_EDITOR = 'graphics.image';
const COMPARE = 'graphics.compareImages';

const isImagePath = (app: Application, path: string) => editorsFor(app, path)[0]?.editor.typeId === IMAGE_EDITOR;

/** The editor group under an element, if it is in the editor area. */
function groupAt(app: Application, element: Element | null): DockviewGroupPanel | undefined {
	if (!element || !app.editorArea.host.contains(element)) return undefined;
	try {
		return app.editorArea.api.groups.find((group) => group.element.contains(element));
	} catch {
		return undefined;
	}
}

function documentOf(app: Application, group: DockviewGroupPanel | undefined): EditorDocument | undefined {
	const viewId = group?.activePanel?.id;
	return viewId ? app.editorArea.documentOfView(viewId) : app.editorArea.activeDocument;
}

/** The image a single dropped or pasted image would be compared with. */
function compareTarget(app: Application, document: EditorDocument | undefined): string | undefined {
	return document?.typeId === IMAGE_EDITOR && document.resource && app.commands.has(COMPARE) ? document.resource : undefined;
}

/**
 * Opens dropped or pasted files: one image onto an open image compares the
 * two, a single folder opens as the project, anything else opens in its
 * editor (in the group it was dropped on).
 */
async function receive(app: Application, items: ExternalItem[], group: DockviewGroupPanel | undefined): Promise<void> {
	if (!items.length) return;
	const { folders, files } = await splitFolders(await localPaths(app, items));
	const image = compareTarget(app, documentOf(app, group));
	const plan = planReceive({ files, folders, compareWith: image, isImage: (p) => isImagePath(app, p) });
	if (plan.skippedFolders) app.notifications.info('Folders were skipped', 'Drop or paste one folder on its own to open it as the project.');
	if (plan.kind === 'openFolder') return void app.run('workspace.openFolder', plan.folder);
	if (plan.kind === 'compare') return void app.run(COMPARE, undefined, [plan.left, plan.right]);
	if (group) group.api.setActive();
	for (const file of plan.files) await app.run('file.openPath', file);
}

/** Outline and label over the place a drop would go. */
class DropOverlay {
	#element: HTMLElement | undefined;

	show(rect: DOMRect, label: string) {
		if (!this.#element) {
			const element = document.createElement('div');
			element.className = 'cc-file-drop-overlay';
			element.setAttribute('aria-hidden', 'true');
			Object.assign(element.style, {
				position: 'fixed',
				zIndex: '1000',
				pointerEvents: 'none',
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				border: '2px dashed var(--cc-accent)',
				borderRadius: 'var(--cc-radius-md)',
				background: 'color-mix(in srgb, var(--cc-accent) 10%, transparent)',
				color: 'var(--cc-fg)',
				font: '500 13px var(--cc-font-ui, inherit)'
			});
			const text = document.createElement('span');
			Object.assign(text.style, { padding: '6px 12px', borderRadius: 'var(--cc-radius-md)', background: 'var(--cc-bg-elevated, var(--cc-bg))', boxShadow: 'var(--cc-shadow-md, none)' });
			element.append(text);
			document.body.append(element);
			this.#element = element;
		}
		Object.assign(this.#element.style, { left: `${rect.left + 4}px`, top: `${rect.top + 4}px`, width: `${rect.width - 8}px`, height: `${rect.height - 8}px` });
		this.#element.firstElementChild!.textContent = label;
	}

	hide() {
		this.#element?.remove();
		this.#element = undefined;
	}
}

function typing(element: Element | null): boolean {
	const el = element as HTMLElement | null;
	return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.classList.contains('cc-select') || el.isContentEditable);
}

/**
 * Files from the file manager: dropped anywhere in the window, or copied and
 * pasted. See docs/decisions/0028-dropped-and-pasted-files.md.
 */
export const externalFilesModule: ModuleDefinition = {
	id: 'externalFiles',
	name: 'Dropped and Pasted Files',
	category: 'Workbench',
	description: 'Open files dropped from the file manager or pasted, copy them into explorer folders, and compare a dropped image with the open one.',
	activation: 'startup',

	activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		void enableDropBridge();
		const overlay = new DropOverlay();

		/** A dialog takes files itself, or not at all: nothing opens behind it. */
		const inDialog = (event: DragEvent) => event.target instanceof Element && !!event.target.closest('.cc-dialog, .cc-dialog-overlay');
		const onDragOver = (event: DragEvent) => {
			// The explorer takes drops onto its folders itself (and stops them here); dockview marks every drag over an editor as handled, so `defaultPrevented` says nothing.
			if (!draggingFiles(event.dataTransfer)) return;
			// Without this the webview would open the file itself, replacing the app.
			event.preventDefault();
			event.dataTransfer!.dropEffect = 'copy';
			if (inDialog(event)) return overlay.hide();
			const group = groupAt(app, event.target as Element);
			const kinds = draggedKinds(event.dataTransfer);
			const image = compareTarget(app, group ? documentOf(app, group) : undefined);
			const host = app.editorArea.host.getBoundingClientRect();
			if (image && kinds.length === 1 && kinds[0]!.startsWith('image/')) overlay.show(group!.element.getBoundingClientRect(), `Compare with ${basename(image)}`);
			else if (group) overlay.show(group.element.getBoundingClientRect(), kinds.length > 1 ? `Open ${kinds.length} files` : 'Open');
			else overlay.show(host, kinds.length > 1 ? `Open ${kinds.length} files` : 'Open');
		};
		const onDragLeave = (event: DragEvent) => {
			// Leaving the window (no element to enter next).
			if (!event.relatedTarget) overlay.hide();
		};
		const onDrop = (event: DragEvent) => {
			overlay.hide();
			if (!draggingFiles(event.dataTransfer)) return;
			event.preventDefault();
			if (inDialog(event)) return;
			const group = groupAt(app, event.target as Element);
			void droppedItems(event).then((items) => receive(app, items, group));
		};
		const onPaste = (event: ClipboardEvent) => {
			if (event.defaultPrevented || typing(document.activeElement)) return;
			const group = groupAt(app, document.activeElement) ?? app.editorArea.api.activeGroup;
			void clipboardFilePaths().then(async (paths) => {
				if (!paths.length) return;
				// The explorer copies into its folder; its Paste may still be disabled when the files were copied outside the app.
				if (app.context.get('explorerFocus') && app.commands.has('explorer.paste')) {
					app.context.set('explorerCanPaste', true);
					return app.run('explorer.paste');
				}
				await receive(
					app,
					paths.map((path) => ({ path })),
					group
				);
			});
		};
		const onDragEnd = () => overlay.hide();

		window.addEventListener('dragover', onDragOver);
		window.addEventListener('dragleave', onDragLeave);
		window.addEventListener('drop', onDrop);
		window.addEventListener('dragend', onDragEnd);
		window.addEventListener('paste', onPaste);
		subs.add({
			dispose: () => {
				overlay.hide();
				window.removeEventListener('dragover', onDragOver);
				window.removeEventListener('dragleave', onDragLeave);
				window.removeEventListener('drop', onDrop);
				window.removeEventListener('dragend', onDragEnd);
				window.removeEventListener('paste', onPaste);
			}
		});
	}
};

import ScanText from '@lucide/svelte/icons/scan-text';
import FileText from '@lucide/svelte/icons/file-text';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename, samePath } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { DocumentModel, OFFICE_EXTENSIONS, PDF_EXTENSIONS } from './document-model.svelte';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		/** Show a PDF again when another program wrote it. */
		'documents.autoReload': boolean;
	}
}

export const PDF_VIEWER = 'documents.pdf';
export const OFFICE_VIEWER = 'documents.office';

/** Models handed out; each is released once no open document holds it. */
const models = new Set<DocumentModel>();

function viewerDocument(app: Application, typeId: string, path: string): DocumentInit {
	const existing = app.documents.all().find((d) => d.resource && samePath(d.resource, path) && d.typeId === typeId);
	const model = new DocumentModel(path);
	models.add(model);
	// The tab shows unsaved edits.
	model.onChange(() => {
		const document = app.documents.all().find((d) => d.model === model);
		if (document && document.dirty !== model.dirty) {
			document.dirty = model.dirty;
			app.documents.notifyContentChanged(document);
		}
	});
	return {
		typeId,
		title: basename(path),
		resource: path,
		singletonKey: existing?.singletonKey ?? `${typeId}:${path}`,
		model,
		// Office files are shown through a converted PDF and cannot be saved here.
		save:
			typeId === PDF_VIEWER
				? async (document) => {
						await model.save(document.resource ?? path);
						document.dirty = model.dirty;
						app.documents.notifyContentChanged(document);
					}
				: undefined
	};
}


const session = (typeId: string) => ({
	save: (document: { resource?: string }) => ({ path: document.resource }),
	restore: (state: unknown, app?: Application) => {
		const path = (state as { path?: unknown })?.path;
		return typeof path === 'string' && app ? viewerDocument(app, typeId, path) : undefined;
	},
	losesChanges: () => true
});

/**
 * Documents: a PDF editor (PDF.js shows, pdf-lib writes) with text, images,
 * drawing, shapes, covering, form fields to fill or add, and page changes;
 * and Word, Excel, PowerPoint and OpenDocument files converted to PDF by
 * LibreOffice when it is installed, view only.
 */
export const documentsModule: ModuleDefinition = {
	id: 'documents',
	name: 'Documents',
	category: 'Editors',
	dependencies: ['text-files'],
	description: 'PDF editor (text, images, drawing, shapes, form fields, pages), and Office files (Word, Excel, PowerPoint) shown as PDFs through LibreOffice.',

	register(ctx) {
		const { app, subscriptions: subs } = ctx;
		const viewer = () => import('./DocumentViewer.svelte');
		subs.add(
			app.settings.register([
				{
					key: 'documents.autoReload',
					title: 'Reload Changed PDFs',
					description: 'Shows an open PDF again when another program writes it, such as a LaTeX build. PDFs with unsaved changes stay as they are.',
					category: 'Documents',
					type: 'boolean',
					default: true
				}
			])
		);
		subs.add(
			app.events.on('document:closed', () => {
				const held = new Set(app.documents.all().map((d) => d.model));
				for (const model of models) {
					if (held.has(model)) continue;
					model.dispose();
					models.delete(model);
				}
			})
		);
		// Undo and Redo for PDF edits, wherever focus is in the window (a page
		// change disables its button while it runs, which drops focus).
		const activePdf = () => {
			const model = app.editorArea.activeDocument?.model;
			return model instanceof DocumentModel && model.editable ? model : undefined;
		};
		const pdfKeys = `activeEditorType == ${PDF_VIEWER} && !inputFocus`;
		subs.add(app.commands.register({ id: 'documents.undo', title: 'Undo PDF Edit', category: 'Documents', keybinding: 'Mod+Z', when: pdfKeys, owner: ctx.id, handler: () => activePdf()?.undo() }));
		subs.add(app.commands.register({ id: 'documents.redo', title: 'Redo PDF Edit', category: 'Documents', keybinding: ['Mod+Y', 'Mod+Shift+Z'], when: pdfKeys, owner: ctx.id, handler: () => activePdf()?.redo() }));
		subs.add(
			app.commands.register({
				id: 'documents.readText',
				title: 'Copy All Text to a Text File (Also Scans)',
				category: 'Documents',
				icon: ScanText,
				when: `activeEditorType == ${PDF_VIEWER} || activeEditorType == ${OFFICE_VIEWER}`,
				owner: ctx.id,
				handler: async () => {
					const model = app.editorArea.activeDocument?.model;
					if (model instanceof DocumentModel) await (await import('./pdf-text')).readPdfText(app, model);
				}
			})
		);
		for (const [typeId, label, extensions] of [
			[PDF_VIEWER, 'PDF Editor', PDF_EXTENSIONS],
			[OFFICE_VIEWER, 'Office Document (PDF preview)', OFFICE_EXTENSIONS]
		] as const) {
			const s = session(typeId);
			subs.add(
				app.editors.register({
					typeId,
					label,
					icon: FileText,
					owner: ctx.id,
					component: viewer,
					files: { extensions: [...extensions], priority: 'default', open: async (path) => viewerDocument(app, typeId, path) },
					session: { ...s, restore: (state) => s.restore(state, app) }
				})
			);
		}
	}
};

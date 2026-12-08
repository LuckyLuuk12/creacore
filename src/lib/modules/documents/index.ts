import FileText from '@lucide/svelte/icons/file-text';
import type { Application } from '#lib/app/application.svelte.ts';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { basename, samePath } from '#lib/core/paths/paths.ts';
import type { DocumentInit } from '#lib/workspace/documents/document-service.svelte.ts';
import { DocumentModel, OFFICE_EXTENSIONS, PDF_EXTENSIONS } from './document-model.svelte';

export const PDF_VIEWER = 'documents.pdf';
export const OFFICE_VIEWER = 'documents.office';

/** Models handed out; each is released once no open document holds it. */
const models = new Set<DocumentModel>();

function viewerDocument(app: Application, typeId: string, path: string): DocumentInit {
	const existing = app.documents.all().find((d) => d.resource && samePath(d.resource, path) && d.typeId === typeId);
	const model = new DocumentModel(path);
	models.add(model);
	return {
		typeId,
		title: basename(path),
		resource: path,
		singletonKey: existing?.singletonKey ?? `${typeId}:${path}`,
		model
	};
}


const session = (typeId: string) => ({
	save: (document: { resource?: string }) => ({ path: document.resource }),
	restore: (state: unknown, app?: Application) => {
		const path = (state as { path?: unknown })?.path;
		return typeof path === 'string' && app ? viewerDocument(app, typeId, path) : undefined;
	}
});

/**
 * Document viewers: PDFs with PDF.js, and Word, Excel, PowerPoint and
 * OpenDocument files converted to PDF by LibreOffice when it is installed.
 * Viewing only; editing stays with the program that made the file
 * ("Open in Default App").
 */
export const documentsModule: ModuleDefinition = {
	id: 'documents',
	name: 'Document Viewer',
	category: 'Editors',
	description: 'PDF viewer, and Office files (Word, Excel, PowerPoint) shown as PDFs through LibreOffice.',

	register(ctx) {
		const { app, subscriptions: subs } = ctx;
		const viewer = () => import('./DocumentViewer.svelte');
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
		for (const [typeId, label, extensions] of [
			[PDF_VIEWER, 'PDF', PDF_EXTENSIONS],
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
					session: { save: s.save, restore: (state) => s.restore(state, app) }
				})
			);
		}
	}
};

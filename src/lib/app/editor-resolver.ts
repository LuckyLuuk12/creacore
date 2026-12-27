import type { Application } from './application.svelte';
import { ContextKeys } from '#lib/core/context/context-key-service.ts';
import { basename, extname, samePath } from '#lib/core/paths/paths.ts';
import type { EditorTypeDescriptor } from '#lib/workspace/registry/editor-registry.ts';

declare module '#lib/core/settings/settings-service.ts' {
	interface SettingValues {
		'workbench.editorAssociations': Record<string, string>;
	}
}

export interface EditorChoice {
	editor: EditorTypeDescriptor;
	priority: 'default' | 'option' | 'fallback';
	/** Chosen through `workbench.editorAssociations`. */
	associated: boolean;
}

function globToRegExp(glob: string): RegExp {
	const source = glob
		.toLowerCase()
		.replace(/[.+^${}()|[\]\\]/g, '\\$&')
		.replace(/\*\*\/?/g, '\u0000')
		.replace(/\*/g, '[^/]*')
		.replace(/\?/g, '[^/]')
		.replace(/\u0000/g, '.*');
	return new RegExp(`^${source}$`);
}

/** The editor type id a user association assigns to a path, if any. */
export function associatedEditor(associations: Record<string, string>, path: string): string | undefined {
	const name = basename(path).toLowerCase();
	const full = path.replace(/\\/g, '/').toLowerCase();
	for (const [glob, typeId] of Object.entries(associations)) {
		const re = globToRegExp(glob.replace(/\\/g, '/'));
		if (re.test(name) || (glob.includes('/') && re.test(full))) return typeId;
	}
	return undefined;
}

/** Editors that can open `path`, best first. */
export function editorsFor(app: Application, path: string): EditorChoice[] {
	const ext = extname(path);
	const associated = associatedEditor(app.settings.get('workbench.editorAssociations') ?? {}, path);
	const rank = { default: 1, option: 2, fallback: 3 };
	const simple = app.context.get(ContextKeys.simpleMode) === true;
	const first = (c: EditorChoice) => (c.priority === 'default' && c.editor.files!.first?.includes(ext) ? 0.5 : 0);
	const matching = new Set(app.editors.all().filter((e) => e.files?.matches?.(path)));
	const sharedOnly = (c: EditorChoice) => (c.editor.files!.extensions.includes(ext) || c.editor.files!.extensions.includes('*') || matching.has(c.editor) ? 0 : 10);
	const place = (c: EditorChoice) => rank[c.priority] + sharedOnly(c) - first(c) + (c.editor.files!.order ?? 0);
	return app.editors
		.all()
		.filter((e) => e.files && (e.files.extensions.includes('*') || e.files.extensions.includes(ext) || matching.has(e) || !!e.files.shared?.extensions.includes(ext)))
		.map((editor) => {
			const files = editor.files!;
			const specific = files.extensions.includes(ext) || matching.has(editor);
			let priority = files.priority ?? 'default';
			if (simple && files.simpleMode === 'advanced') priority = 'option';
			if (simple && files.simpleMode === 'viewer') priority = 'default';
			return { editor, associated: editor.typeId === associated, priority: priority === 'default' && !specific ? 'option' : priority };
		})
		// An editor that only shares the extension comes last: its turn is when it recognises the content (see `recognised`).
		.sort((a, b) => Number(b.associated) - Number(a.associated) || place(a) - place(b));
}

/** An editor that recognises the content of a file whose extension several kinds of file share. */
async function recognised(choices: EditorChoice[], path: string): Promise<EditorChoice | undefined> {
	const ext = extname(path);
	for (const choice of choices) {
		const shared = choice.editor.files?.shared;
		if (!shared?.extensions.includes(ext)) continue;
		try {
			if (await shared.matches(path)) return choice;
		} catch {
			// Unreadable: let the other editors try.
		}
	}
	return undefined;
}

/**
 * Opens a file in the right editor: an open document of the file is
 * focused, otherwise the associated, default or fallback editor opens it.
 * Pass `typeId` to force an editor ("Open With").
 */
export async function openFile(app: Application, path: string, typeId?: string): Promise<boolean> {
	const open = app.documents.all().find((d) => d.resource && samePath(d.resource, path) && (!typeId || d.typeId === typeId));
	if (open) {
		app.editorArea.openDocument(open);
		return true;
	}
	const choices = editorsFor(app, path);
	const choice = typeId ? choices.find((c) => c.editor.typeId === typeId) : (choices.find((c) => c.associated) ?? (await recognised(choices, path)) ?? choices.find((c) => c.priority !== 'option') ?? choices[0]);
	if (!choice) {
		app.notifications.warn(`No editor can open "${basename(path)}"`);
		return false;
	}
	const init = await choice.editor.files!.open(path);
	if (!init) return false;
	app.editorArea.open(init);
	return true;
}

/** Quick pick of the editors for a file; can also make the choice the default for its extension. */
export async function openFileWith(app: Application, path: string): Promise<void> {
	const choices = editorsFor(app, path);
	if (!choices.length) {
		app.notifications.warn(`No editor can open "${basename(path)}"`);
		return;
	}
	const ext = extname(path).toLowerCase();
	const current = choices[0]!.editor.typeId;
	const picked = await app.quickInput.show({
		placeholder: `Open "${basename(path)}" with…`,
		items: [
			...choices.map((c) => ({
				id: c.editor.typeId,
				label: c.editor.label,
				icon: c.editor.icon,
				description: c.editor.typeId === current ? 'current default' : undefined
			})),
			...(ext ? [{ id: '+default', label: `Configure default editor for "*.${ext}"…`, group: 'Settings' }] : [])
		]
	});
	if (!picked) return;
	if (picked.id !== '+default') {
		await openFile(app, path, picked.id);
		return;
	}
	const editor = await app.quickInput.show({
		placeholder: `Default editor for "*.${ext}"`,
		items: choices.map((c) => ({ id: c.editor.typeId, label: c.editor.label, icon: c.editor.icon }))
	});
	if (!editor) return;
	const associations = { ...(app.settings.get('workbench.editorAssociations') ?? {}), [`*.${ext}`]: editor.id };
	app.settings.set('workbench.editorAssociations', associations);
	await openFile(app, path, editor.id);
}

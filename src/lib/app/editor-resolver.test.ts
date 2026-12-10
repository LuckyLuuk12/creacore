import { describe, expect, it } from 'vitest';
import type { Application } from './application.svelte';
import { editorsFor, openFile } from './editor-resolver';
import type { EditorTypeDescriptor } from '#lib/workspace/registry/editor-registry.ts';

/** A video editor that shares `.ts` with TypeScript, and the text editor that opens everything else. */
function fakeApp(transportStreams: string[]) {
	const opened: string[] = [];
	const editor = (typeId: string, files: EditorTypeDescriptor['files']) =>
		({ typeId, label: typeId, component: async () => ({ default: undefined as never }), files }) as EditorTypeDescriptor;
	const editors = [
		editor('text', { extensions: ['*'], priority: 'fallback', open: async (path) => ({ typeId: 'text', title: path, model: {} }) }),
		editor('video', {
			extensions: ['mp4'],
			priority: 'default',
			open: async (path) => ({ typeId: 'video', title: path, model: {} }),
			shared: { extensions: ['ts', 'mts'], matches: async (path) => transportStreams.includes(path) }
		})
	];
	const app = {
		editors: { all: () => editors },
		settings: { get: () => ({}) },
		documents: { all: () => [] },
		editorArea: { open: (init: { typeId: string }) => opened.push(init.typeId) },
		notifications: { warn: () => undefined }
	} as unknown as Application;
	return { app, opened };
}

describe('editor resolver', () => {
	it('opens TypeScript as text and transport streams as video', async () => {
		const { app, opened } = fakeApp(['/clip.ts']);
		await openFile(app, '/main.ts');
		await openFile(app, '/clip.ts');
		await openFile(app, '/movie.mp4');
		expect(opened).toEqual(['text', 'video', 'video']);
	});

	it('lists the text editor first for a shared extension, the video editor as an option', () => {
		const { app } = fakeApp([]);
		expect(editorsFor(app, '/main.ts').map((c) => [c.editor.typeId, c.priority])).toEqual([
			['text', 'fallback'],
			['video', 'option']
		]);
	});
});

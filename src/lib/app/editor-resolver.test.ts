import { describe, expect, it } from 'vitest';
import type { Application } from './application.svelte';
import { editorsFor, openFile } from './editor-resolver';
import type { EditorTypeDescriptor } from '#lib/workspace/registry/editor-registry.ts';

/** A video editor that shares `.ts` with TypeScript, and the text editor that opens everything else. */
function fakeApp(transportStreams: string[], simpleMode = false) {
	const opened: string[] = [];
	const editor = (typeId: string, files: EditorTypeDescriptor['files']) =>
		({ typeId, label: typeId, component: async () => ({ default: undefined as never }), files }) as EditorTypeDescriptor;
	const editors = [
		editor('text', { extensions: ['*'], priority: 'fallback', open: async (path) => ({ typeId: 'text', title: path, model: {} }) }),
		editor('viewer', { extensions: ['mp4'], priority: 'option', simpleMode: 'viewer', open: async (path) => ({ typeId: 'viewer', title: path }) }),
		editor('video', {
			extensions: ['mp4'],
			priority: 'default',
			simpleMode: 'advanced',
			open: async (path) => ({ typeId: 'video', title: path, model: {} }),
			shared: { extensions: ['ts', 'mts'], matches: async (path) => transportStreams.includes(path) }
		})
	];
	const app = {
		editors: { all: () => editors },
		settings: { get: () => ({}) },
		context: { get: (key: string) => (key === 'simpleMode' ? simpleMode : undefined) },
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

	it('opens videos in the viewer in the phone\'s simple mode, and in the editor otherwise', async () => {
		const simple = fakeApp([], true);
		await openFile(simple.app, '/movie.mp4');
		expect(simple.opened).toEqual(['viewer']);
		expect(editorsFor(simple.app, '/movie.mp4').map((c) => c.editor.typeId)).toEqual(['viewer', 'video', 'text']);
		const full = fakeApp([]);
		await openFile(full.app, '/movie.mp4');
		expect(full.opened).toEqual(['video']);
	});

	it('puts an editor with a pattern of its own before the text editor, and before or after the others', async () => {
		const { app, opened } = fakeApp([]);
		const files = { extensions: [], priority: 'default' as const, order: 0.5, matches: (path: string) => /\.(mp4|class)$/.test(path), open: async (path: string) => ({ typeId: 'extra', title: path }) };
		(app.editors.all() as EditorTypeDescriptor[]).push({ typeId: 'extra', label: 'Extra', component: async () => ({ default: undefined as never }), files });
		await openFile(app, '/A.class');
		await openFile(app, '/movie.mp4');
		files.order = -0.9;
		await openFile(app, '/movie.mp4');
		expect(opened).toEqual(['extra', 'video', 'extra']);
		expect(editorsFor(app, '/main.ts').some((c) => c.editor.typeId === 'extra')).toBe(false);
	});
});

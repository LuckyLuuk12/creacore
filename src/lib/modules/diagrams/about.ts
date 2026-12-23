import type { ModuleDefinition } from '#lib/app/module.ts';

export const diagramsModule: ModuleDefinition = {
	id: 'diagrams',
	name: 'Diagrams',
	category: 'Editors',
	description: 'Write Mermaid diagrams (.mmd) and see them drawn as you type. Opens and changes draw.io and Excalidraw diagrams in their own files.',
	enabledByDefault: false,
	suggestFor: { files: ['mmd', 'mermaid', 'drawio', 'dio', 'excalidraw'] },
	dependencies: ['text-files', 'markdown'],
	load: async () => (await import('./index')).diagramsParts
};

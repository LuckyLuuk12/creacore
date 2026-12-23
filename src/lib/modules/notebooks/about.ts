import type { ModuleDefinition } from '#lib/app/module.ts';

export const notebooksModule: ModuleDefinition = {
	id: 'notebooks',
	name: 'Notebooks',
	category: 'Editors',
	description: 'Read and write Jupyter notebooks (.ipynb), and run their Python cells with the Python of this computer.',
	enabledByDefault: false,
	suggestFor: { files: ['ipynb'] },
	dependencies: ['text-files', 'markdown'],
	load: async () => (await import('./index')).notebooksParts
};

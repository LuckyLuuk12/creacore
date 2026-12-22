import type { Snippet } from './snippets';

/** Snippets of the open folder (`.vscode/*.code-snippets`). */
export const projectSnippets = $state<{ list: Snippet[] }>({ list: [] });

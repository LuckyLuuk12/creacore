import type { ExplorerModel } from './explorer-model.svelte';

/** Reactive holder, so a panel that mounts before activation finishes still gets the model. */
export const explorerState = $state<{ model?: ExplorerModel; /** Files on the system clipboard, last checked. */ systemFiles: string[] }>({ systemFiles: [] });

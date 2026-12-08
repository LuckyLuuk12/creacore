import type { GitModel } from './git-model.svelte';

/** Reactive holder, so a panel that mounts before activation finishes still gets the model. */
export const gitState = $state<{ model?: GitModel }>({});

export function gitModel(): GitModel | undefined {
	return gitState.model;
}

/** Document model of a diff editor. */
export interface DiffModel {
	root: string;
	path: string;
	staged: boolean;
}

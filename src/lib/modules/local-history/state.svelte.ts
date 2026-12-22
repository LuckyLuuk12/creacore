import type { LocalHistory } from './service.svelte';
import type { FileVersion } from './store';

/** The service while the module is on. */
export const historyState = $state<{ service: LocalHistory | undefined }>({ service: undefined });

/** Model of a version shown in an editor tab. */
export interface VersionModel {
	path: string;
	version: FileVersion;
}

import type { ExtensionService } from './host/service.svelte';

/** The extension service of this window while the module is active. */
export const extensionHost = $state<{ current: ExtensionService | undefined }>({ current: undefined });

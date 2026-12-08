import type { TerminalService } from './terminal-service.svelte';

/** Reactive holder, so a panel that mounts before activation finishes still gets the service. */
export const terminalState = $state<{ service?: TerminalService }>({});

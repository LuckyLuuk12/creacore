import type { GuestSession } from './guest.svelte';
import type { HostSession } from './host.svelte';
import type { People } from './people.svelte';

/** The session of this window, if there is one: as the host or as a guest. */
class LiveShareState {
	session = $state.raw<HostSession | GuestSession | undefined>(undefined);
	people = $state.raw<People | undefined>(undefined);
	/** Why the last one ended. */
	ended = $state<string | undefined>(undefined);
}

export const live = new LiveShareState();

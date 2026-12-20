import { deviceRoot } from '#lib/app/remote-fs.ts';
import { filesState } from '#lib/modules/files/state.svelte.ts';
import { net, type NetStatus, type PairingProgress } from './api';

/** The sync service's state, refreshed whenever it changes (`net://changed`). */
class SyncState {
	status = $state<NetStatus | undefined>(undefined);
	/** While pairing from this device: the code to compare on the other one. */
	pairing = $state<PairingProgress | undefined>(undefined);
	error = $state<string | undefined>(undefined);
	/** Called with each new status (the module keeps its context keys in step). */
	onStatus: ((status: NetStatus) => void) | undefined;
	#refreshing: Promise<void> | undefined;

	get connected(): number {
		return this.status?.peers.filter((p) => p.connected).length ?? 0;
	}

	refresh(): Promise<void> {
		this.#refreshing ??= net
			.status()
			.then((status) => {
				this.status = status;
				this.onStatus?.(status);
				// Folder windows show devices by name.
				const names: Record<string, string> = {};
				for (const p of status.peers) names[deviceRoot(p.id)] = p.name;
				filesState.deviceNames = names;
			})
			.catch((e: unknown) => {
				this.error = String(e);
			})
			.finally(() => (this.#refreshing = undefined));
		return this.#refreshing;
	}
}

export const sync = new SyncState();

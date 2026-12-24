import { checkForUpdate, isUpdaterAvailable, relaunch, type AvailableUpdate } from './native';
import { nativeErrorMessage } from './native-project';

export type UpdateStatus = 'idle' | 'unconfigured' | 'checking' | 'upToDate' | 'available' | 'installing' | 'error';

/**
 * Update state of this window, shared by the title bar's CreaCore menu and
 * Help > Check for Updates (ADR 0008). A quiet check runs once at startup so
 * the title bar can show that an update is waiting.
 */
class UpdateState {
	status = $state<UpdateStatus>('idle');
	update = $state.raw<AvailableUpdate | undefined>(undefined);
	/** Download progress while installing (0..1), when known. */
	progress = $state<number | undefined>(undefined);
	error = $state<string | undefined>(undefined);
	checkedAt = $state<number | undefined>(undefined);
	#checking: Promise<AvailableUpdate | undefined> | undefined;

	/** Checks the update endpoint; resolves to the update, if any. */
	check(): Promise<AvailableUpdate | undefined> {
		this.#checking ??= this.#check().finally(() => (this.#checking = undefined));
		return this.#checking;
	}

	async #check(): Promise<AvailableUpdate | undefined> {
		if (this.status === 'installing') return this.update;
		this.error = undefined;
		if (!(await isUpdaterAvailable())) {
			this.status = 'unconfigured';
			return undefined;
		}
		this.status = 'checking';
		try {
			this.update = await checkForUpdate();
			this.status = this.update ? 'available' : 'upToDate';
			this.checkedAt = Date.now();
			return this.update;
		} catch (error) {
			this.status = 'error';
			this.error = nativeErrorMessage(error);
			return undefined;
		}
	}

	/**
	 * Downloads the available update, saves state (`beforeRestart`, which
	 * returns false to call it off), then installs and restarts. State is saved
	 * before installing because on Windows installing ends the app straight away.
	 */
	async install(beforeRestart: () => Promise<boolean>): Promise<void> {
		const update = this.update;
		if (!update || this.status === 'installing') return;
		this.status = 'installing';
		this.progress = undefined;
		try {
			await update.download((fraction) => (this.progress = fraction));
			if (!(await beforeRestart())) {
				this.status = 'available';
				this.progress = undefined;
				return;
			}
			await update.install();
		} catch (error) {
			this.status = 'error';
			this.error = nativeErrorMessage(error);
			throw error;
		}
		if (update.handedOff) {
			// Android's installer has taken over and restarts the app; if the user cancels it, Update Now works again.
			this.status = 'available';
			this.progress = undefined;
			return;
		}
		await relaunch();
	}
}

export const updates = new UpdateState();

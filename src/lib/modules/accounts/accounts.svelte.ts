import type { Application } from '#lib/app/application.svelte.ts';
import { accounts as native, nativeErrorMessage, type GitAccount, type GitProvider } from '#lib/app/native-project.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';

export const PROVIDERS: Record<GitProvider, { label: string; host: string }> = {
	github: { label: 'GitHub', host: 'github.com' },
	gitlab: { label: 'GitLab', host: 'gitlab.com' },
	other: { label: 'Other Git host', host: '' }
};

export function providerOfHost(host: string): GitProvider {
	if (host === 'github.com' || host.startsWith('github.')) return 'github';
	if (host === 'gitlab.com' || host.startsWith('gitlab.')) return 'gitlab';
	return 'other';
}

export function accountLabel(account: GitAccount): string {
	return `${account.username} (${account.provider === 'other' ? account.host : PROVIDERS[account.provider].label}${account.provider !== 'other' && account.host !== PROVIDERS[account.provider].host ? `, ${account.host}` : ''})`;
}

/**
 * Accounts the user signed in to. Only names are kept here; the tokens
 * live in the operating system's credential store, managed by git's
 * credential helper (Git Credential Manager), and are shared with git in
 * the terminal.
 */
export class AccountsService {
	list = $state<GitAccount[]>([]);
	busy = $state<string | undefined>(undefined);

	#store: PersistedDocument<{ accounts: GitAccount[] }>;

	constructor(private readonly app: Application) {
		this.#store = new PersistedDocument(app.storage, {
			key: 'accounts',
			version: 1,
			defaults: () => ({ accounts: [] }),
			onError: (error, phase) => app.logs.scoped('accounts').error(`Accounts ${phase} failed`, error)
		});
	}

	async load(): Promise<void> {
		await this.#store.load();
		this.list = [...this.#store.value.accounts];
	}

	forHost(host: string): GitAccount[] {
		return this.list.filter((a) => a.host === host);
	}

	#save(): void {
		this.#store.update((d) => {
			d.accounts = $state.snapshot(this.list) as GitAccount[];
		});
	}

	#remember(account: GitAccount): void {
		this.list = [...this.list.filter((a) => !(a.host === account.host && a.username === account.username)), account];
		this.#save();
	}

	/** Explains what is needed when no credential manager is configured; true when sign-in can proceed. */
	async #checkHelper(): Promise<boolean> {
		const info = await native.helper().catch(() => undefined);
		if (info && (info.manager || info.helpers.length)) return true;
		const choice = await this.app.dialogs.confirm({
			title: 'No credential manager found',
			message:
				'Signing in with the browser needs Git Credential Manager, which comes with Git for Windows (and is available for macOS and Linux). It keeps you signed in, for the app and for git in the terminal.\n\nYou can also sign in with a personal access token.',
			buttons: [
				{ id: 'token', label: 'Use a Token…', kind: 'primary' },
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'cancel'
		});
		if (choice === 'token') await this.app.run('accounts.signInWithToken');
		return false;
	}

	/** Browser sign-in through the credential helper. */
	async signIn(provider: GitProvider, host = PROVIDERS[provider].host): Promise<GitAccount | undefined> {
		if (!native.available()) {
			this.app.notifications.info('Signing in needs the desktop app');
			return undefined;
		}
		if (!(await this.#checkHelper())) return undefined;
		this.busy = `Signing in to ${host}…`;
		try {
			const account = await this.app.notifications.withProgress(
				{ title: `Signing in to ${host}`, source: 'Accounts' },
				async (progress) => {
					progress.report({ message: 'Finish signing in in the window that opened.' });
					return native.signIn(provider, host);
				}
			);
			this.#remember(account);
			this.app.notifications.success(`Signed in as ${account.username}`, account.name ?? host);
			return account;
		} catch (error) {
			this.app.notifications.error(`Could not sign in to ${host}`, nativeErrorMessage(error));
			return undefined;
		} finally {
			this.busy = undefined;
		}
	}

	async signInWithToken(provider: GitProvider, host: string, username: string, token: string): Promise<GitAccount | undefined> {
		try {
			const account = await native.signInWithToken(provider, host, username, token);
			this.#remember(account);
			this.app.notifications.success(`Signed in as ${account.username}`, host);
			return account;
		} catch (error) {
			this.app.notifications.error(`Could not sign in to ${host}`, nativeErrorMessage(error));
			return undefined;
		}
	}

	async signOut(account: GitAccount): Promise<void> {
		const choice = await this.app.dialogs.confirm({
			title: `Sign out ${account.username}?`,
			message: `The stored login for ${account.host} is removed from the credential manager. Git in the terminal is signed out of this account too.`,
			buttons: [
				{ id: 'out', label: 'Sign Out', kind: 'danger' },
				{ id: 'cancel', label: 'Cancel', kind: 'secondary' }
			],
			cancelId: 'cancel'
		});
		if (choice !== 'out') return;
		try {
			if (native.available()) await native.signOut(account.host, account.username);
		} catch (error) {
			this.app.notifications.warn('The credential manager could not remove the login', nativeErrorMessage(error));
		}
		this.list = this.list.filter((a) => a !== account);
		this.#save();
		this.app.notifications.info(`Signed out ${account.username}`);
	}

	flush(): Promise<void> {
		return this.#store.flush();
	}
}

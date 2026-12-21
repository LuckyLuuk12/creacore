import CircleUser from '@lucide/svelte/icons/circle-user-round';
import LogIn from '@lucide/svelte/icons/log-in';
import LogOut from '@lucide/svelte/icons/log-out';
import KeyRound from '@lucide/svelte/icons/key-round';
import type { ModuleDefinition } from '#lib/app/module.ts';
import { openExternalUrl } from '#lib/app/native.ts';
import type { GitProvider } from '#lib/app/native-project.ts';
import { ToolbarZones } from '#lib/core/toolbar/toolbar-registry.ts';
import { accountLabel, PROVIDERS, type AccountsService } from './accounts.svelte';
import { accountsState } from './state.svelte';

const providers = () => accountsState.providers;

export function accountsService(): AccountsService | undefined {
	return accountsState.service;
}

const HOST = /^[a-z0-9.-]+(:\d+)?$/i;

/**
 * Accounts on GitHub, GitLab and other Git hosts. Sign-in uses git's
 * credential helper, so the app and git in the terminal share one login.
 */
export const accountsModule: ModuleDefinition = {
	id: 'accounts',
	name: 'Accounts',
	desktopOnly: true,
	category: 'Tools',
	description: 'Sign in to GitHub, GitLab or other Git hosts once to push and publish repositories, and to services that modules add (such as Spotify).',
	activation: 'startup',

	register(ctx) {
		const { app, subscriptions: subs, id } = ctx;
		const commands = [
			{ id: 'accounts.manage', title: 'Manage Accounts…', icon: CircleUser },
			{ id: 'accounts.signIn', title: 'Sign In…', icon: LogIn },
			{ id: 'accounts.signInWithToken', title: 'Sign In with Access Token…', icon: KeyRound },
			{ id: 'accounts.signOut', title: 'Sign Out…', icon: LogOut }
		];
		for (const c of commands) subs.add(app.commands.register({ ...c, category: 'Accounts', owner: id }));
		subs.add(
			app.toolbar.register({
				id: 'accounts.manage',
				label: 'Accounts',
				zone: ToolbarZones.end,
				order: 5,
				icon: CircleUser,
				command: 'accounts.manage',
				owner: id
			})
		);
	},

	async activate(ctx) {
		const { app, subscriptions: subs } = ctx;
		const { AccountsService } = await import('./accounts.svelte');
		const service = new AccountsService(app);
		await service.load();
		accountsState.service = service;
		subs.add({
			dispose: () => {
				void service.flush();
				if (accountsState.service === service) accountsState.service = undefined;
			}
		});
		const set = (command: string, handler: (...args: unknown[]) => unknown) => subs.add(app.commands.setHandler(command, handler));

		const pickHost = async (provider: GitProvider): Promise<string | undefined> => {
			const fallback = PROVIDERS[provider].host;
			if (provider !== 'other') {
				const picked = await app.quickInput.show({
					placeholder: `${PROVIDERS[provider].label}: which server?`,
					items: [
						{ id: fallback, label: fallback, description: provider === 'github' ? 'GitHub.com' : 'GitLab.com' },
						{ id: '+custom', label: `Self-hosted ${PROVIDERS[provider].label}…` }
					]
				});
				if (!picked || picked.id !== '+custom') return picked?.id;
			}
			return (
				await app.dialogs.prompt({
					title: provider === 'other' ? 'Sign in to a Git host' : `Self-hosted ${PROVIDERS[provider].label}`,
					message: 'The host name of the server, such as git.example.com.',
					placeholder: 'git.example.com',
					validate: (v) => (HOST.test(v.trim()) ? undefined : 'Enter a host name without https://')
				})
			)?.trim();
		};

		const signIn = async (provider?: unknown, host?: unknown) => {
			let p = typeof provider === 'string' ? (provider as GitProvider) : undefined;
			if (!p) {
				const picked = await app.quickInput.show({
					placeholder: 'Sign in to…',
					items: [
						{ id: 'github', label: 'GitHub', description: 'browser sign-in' },
						{ id: 'gitlab', label: 'GitLab', description: 'browser sign-in' },
						{ id: 'other', label: 'Other Git host…' },
						{ id: '+token', label: 'Use a personal access token…', group: 'Other ways' },
						...providers().map((p, i) => ({ id: `+provider:${p.id}`, label: p.label, icon: p.icon, group: i === 0 ? 'Other services' : undefined }))
					]
				});
				if (!picked) return undefined;
				if (picked.id === '+token') return app.run('accounts.signInWithToken');
				if (picked.id.startsWith('+provider:')) return providers().find((p) => `+provider:${p.id}` === picked.id)?.signIn();
				p = picked.id as GitProvider;
			}
			const h = typeof host === 'string' ? host : await pickHost(p);
			if (!h) return undefined;
			return service.signIn(p, h);
		};
		set('accounts.signIn', signIn);

		set('accounts.signInWithToken', async () => {
			const picked = await app.quickInput.show({
				placeholder: 'Token for…',
				items: [
					{ id: 'github', label: 'GitHub', description: 'needs the "repo" scope to publish' },
					{ id: 'gitlab', label: 'GitLab', description: 'needs "api" or "write_repository"' },
					{ id: 'other', label: 'Other Git host…' }
				]
			});
			if (!picked) return;
			const provider = picked.id as GitProvider;
			const host = await pickHost(provider);
			if (!host) return;
			const tokenPage =
				provider === 'github'
					? `https://${host === 'github.com' ? 'github.com' : host}/settings/tokens/new?scopes=repo,workflow&description=CreaCore`
					: provider === 'gitlab'
						? `https://${host}/-/user_settings/personal_access_tokens?name=CreaCore&scopes=api,write_repository`
						: undefined;
			if (tokenPage) {
				const open = await app.dialogs.confirm({
					title: 'Create an access token',
					message: `Create a token on ${host}, copy it, and paste it in the next step. The token is stored in your system's credential store, not in the app's files.`,
					buttons: [
						{ id: 'open', label: 'Open Token Page', kind: 'primary' },
						{ id: 'have', label: 'I Have a Token', kind: 'secondary' }
					],
					cancelId: 'have'
				});
				if (open === 'open') await openExternalUrl(tokenPage).catch(() => undefined);
			}
			const username =
				provider === 'other'
					? await app.dialogs.prompt({ title: `User name on ${host}`, validate: (v) => (v.trim() ? undefined : 'Enter your user name') })
					: '';
			if (username === undefined) return;
			const token = await app.dialogs.prompt({
				title: `Access token for ${host}`,
				placeholder: 'Paste the token',
				password: true,
				okLabel: 'Sign In',
				validate: (v) => (v.trim().length < 8 ? 'This does not look like a token' : undefined)
			});
			if (!token) return;
			await service.signInWithToken(provider, host, username.trim(), token.trim());
		});

		set('accounts.signOut', async () => {
			const others = providers().flatMap((p) => p.accounts().map((a) => ({ provider: p, account: a })));
			if (!service.list.length && !others.length) {
				app.notifications.info('You are not signed in to any account');
				return;
			}
			const picked = await app.quickInput.show({
				placeholder: 'Sign out of…',
				items: [
					...service.list.map((a, i) => ({ id: String(i), label: accountLabel(a), description: a.name ?? undefined })),
					...others.map((o, i) => ({ id: `p:${i}`, label: `${o.account.label} (${o.provider.label})`, description: o.account.description, icon: o.provider.icon }))
				]
			});
			if (!picked) return;
			if (picked.id.startsWith('p:')) {
				const o = others[Number(picked.id.slice(2))]!;
				await o.provider.signOut(o.account.id);
			} else await service.signOut(service.list[Number(picked.id)]!);
		});

		set('accounts.manage', async () => {
			const picked = await app.quickInput.show({
				placeholder: service.list.length || providers().some((p) => p.accounts().length) ? 'Accounts' : 'You are not signed in',
				items: [
					...service.list.map((a, i) => ({
						id: `out:${i}`,
						label: accountLabel(a),
						description: a.name ? `${a.name}, select to sign out` : 'select to sign out',
						icon: CircleUser,
						group: i === 0 ? 'Signed in' : undefined
					})),
					{ id: 'in:github', label: 'Sign in to GitHub', icon: LogIn, group: 'Add an account' },
					{ id: 'in:gitlab', label: 'Sign in to GitLab', icon: LogIn },
					{ id: 'in:other', label: 'Sign in to another Git host…', icon: LogIn },
					{ id: 'token', label: 'Sign in with an access token…', icon: KeyRound },
					...providers().flatMap((p) => [
						...p.accounts().map((a, i) => ({ id: `pout:${p.id}:${a.id}`, label: `${a.label} (${p.label})`, description: a.description ? `${a.description}, select to sign out` : 'select to sign out', icon: p.icon ?? CircleUser, group: i === 0 ? p.label : undefined })),
						{ id: `pin:${p.id}`, label: `Sign in to ${p.label}`, icon: p.icon ?? LogIn, group: p.accounts().length ? undefined : p.label }
					])
				]
			});
			if (!picked) return;
			if (picked.id.startsWith('pout:') || picked.id.startsWith('pin:')) {
				const [kind, providerId, ...rest] = picked.id.split(':');
				const provider = providers().find((p) => p.id === providerId);
				if (kind === 'pin') await provider?.signIn();
				else await provider?.signOut(rest.join(':'));
				return;
			}
			const [kind, value] = picked.id.split(':');
			if (kind === 'out') await service.signOut(service.list[Number(value)]!);
			else if (kind === 'in') await signIn(value);
			else if (kind === 'token') await app.run('accounts.signInWithToken');
		});
	}
};
